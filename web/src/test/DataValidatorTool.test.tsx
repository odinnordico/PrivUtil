import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DataValidatorTool } from '../components/DataValidatorTool';
import { client } from '../lib/client';
import { DataFormat, ValidateResponse } from '../proto/proto/privutil';
import { deferred } from './helpers';

vi.mock('../lib/client', () => ({
  client: { validateData: vi.fn() },
}));

const validateData = client.validateData as unknown as Mock;
const wait = { timeout: 2000 };

beforeEach(() => {
  vi.resetAllMocks();
});

const editor = () => screen.getByRole('textbox');
const type = (value: string) => fireEvent.change(editor(), { target: { value } });

describe('DataValidatorTool', () => {
  it('starts idle and does not call the backend', () => {
    render(<DataValidatorTool />);

    expect(screen.getByText('Enter input to validate')).toBeInTheDocument();
    expect(validateData).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON', '{\n  "name": "Alice",\n  "age": 30\n}'],
    ['YAML', 'name: Alice\nage: 30'],
    ['XML', '<person>\n  <name>Alice</name>\n  <age>30</age>\n</person>'],
    ['TOML', 'name = "Alice"\nage = 30'],
  ])('shows a %s example as the placeholder', (format, placeholder) => {
    render(<DataValidatorTool />);

    fireEvent.click(screen.getByRole('button', { name: format }));

    expect(editor()).toHaveAttribute('placeholder', placeholder);
  });

  it('reports valid input for the selected format', async () => {
    validateData.mockResolvedValue(ValidateResponse.create({ valid: true }));
    render(<DataValidatorTool />);

    type('{"a":1}');

    expect(await screen.findByText('Input is valid JSON', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('Valid')).toBeInTheDocument();
    expect(validateData).toHaveBeenCalledWith({ data: '{"a":1}', format: DataFormat.JSON });
  });

  it.each([
    ['YAML', DataFormat.YAML],
    ['XML', DataFormat.XML],
    ['TOML', DataFormat.TOML],
  ])('re-validates the existing input when switching to %s', async (label, format) => {
    validateData.mockResolvedValue(ValidateResponse.create({ valid: true }));
    render(<DataValidatorTool />);
    type('some: data');
    await screen.findByText('Input is valid JSON', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: label }));

    await waitFor(() => expect(validateData).toHaveBeenLastCalledWith({ data: 'some: data', format }), wait);
    expect(await screen.findByText(`Input is valid ${label}`, {}, wait)).toBeInTheDocument();
  });

  it('shows a validating indicator while the request is in flight', async () => {
    const pending = deferred<ValidateResponse>();
    validateData.mockReturnValue(pending.promise);
    render(<DataValidatorTool />);

    type('{}');
    expect(await screen.findByText('Validating…', {}, wait)).toBeInTheDocument();

    pending.resolve(ValidateResponse.create({ valid: true }));
    expect(await screen.findByText('Valid', {}, wait)).toBeInTheDocument();
  });

  describe('invalid input', () => {
    it.each([
      ['line and column', { line: 3, column: 7 }, 'Line 3, Column 7'],
      ['only a line', { line: 3, column: 0 }, 'Line 3'],
      ['only a column', { line: 0, column: 7 }, 'Column 7'],
    ])('shows the position when the backend reports %s', async (_name, position, expected) => {
      validateData.mockResolvedValue(ValidateResponse.create({ valid: false, error: 'unexpected token', ...position }));
      render(<DataValidatorTool />);

      type('{');

      expect(await screen.findByText('unexpected token', {}, wait)).toBeInTheDocument();
      expect(screen.getByText(expected)).toBeInTheDocument();
      expect(screen.getByText('Invalid')).toBeInTheDocument();
    });

    it('omits the position when none is reported', async () => {
      validateData.mockResolvedValue(ValidateResponse.create({ valid: false, error: 'bad input', line: 0, column: 0 }));
      render(<DataValidatorTool />);

      type('x');

      expect(await screen.findByText('bad input', {}, wait)).toBeInTheDocument();
      expect(screen.queryByText(/Line|Column/)).not.toBeInTheDocument();
    });

    it('falls back to a generic message when the backend sends none', async () => {
      validateData.mockResolvedValue({ valid: false, line: 0, column: 0 });
      render(<DataValidatorTool />);

      type('x');

      expect(await screen.findByText('Invalid input', {}, wait)).toBeInTheDocument();
    });

    it('shows a connectivity hint when the request fails', async () => {
      validateData.mockRejectedValue(new Error('network down'));
      render(<DataValidatorTool />);

      type('x');

      expect(await screen.findByText('Validation failed — is the server running?', {}, wait)).toBeInTheDocument();
    });
  });

  it('returns to idle when the input is cleared', async () => {
    validateData.mockResolvedValue(ValidateResponse.create({ valid: true }));
    render(<DataValidatorTool />);
    type('{}');
    await screen.findByText('Valid', {}, wait);

    type('   ');

    expect(await screen.findByText('Enter input to validate', {}, wait)).toBeInTheDocument();
    expect(validateData).toHaveBeenCalledTimes(1);
  });

  it('debounces rapid typing into a single request', async () => {
    validateData.mockResolvedValue(ValidateResponse.create({ valid: true }));
    render(<DataValidatorTool />);

    type('{');
    type('{"');
    type('{"a":1}');

    await screen.findByText('Valid', {}, wait);
    expect(validateData).toHaveBeenCalledTimes(1);
    expect(validateData).toHaveBeenCalledWith({ data: '{"a":1}', format: DataFormat.JSON });
  });

  it('does not call the backend when unmounted before the debounce fires', async () => {
    const { unmount } = render(<DataValidatorTool />);
    type('{}');
    unmount();

    await new Promise((r) => setTimeout(r, 450));

    await waitFor(() => expect(validateData).not.toHaveBeenCalled());
  });
});
