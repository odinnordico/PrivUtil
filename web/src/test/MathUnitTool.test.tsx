import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MathUnitTool } from '../components/MathUnitTool';
import { client } from '../lib/client';
import {
  PercentMode,
  UnitCategory,
  MathEvalResponse,
  PercentageResponse,
  TempConvertResponse,
  UnitConvertResponse,
} from '../proto/proto/privutil';
import { installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: {
    mathEval: vi.fn(),
    percentageCalc: vi.fn(),
    tempConvert: vi.fn(),
    unitConvert: vi.fn(),
  },
}));

const mathEval = client.mathEval as unknown as Mock;
const percentageCalc = client.percentageCalc as unknown as Mock;
const tempConvert = client.tempConvert as unknown as Mock;
const unitConvert = client.unitConvert as unknown as Mock;

const wait = { timeout: 2000 };
const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));

let writeText: Mock;

beforeEach(() => {
  vi.resetAllMocks();
  writeText = installClipboard();
});

const openTab = (name: string) => {
  const view = render(<MathUnitTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

describe('MathUnitTool', () => {
  it.each([
    ['Math Evaluator', () => screen.getByPlaceholderText(/^pi \* r\^2 or/)],
    ['% Calculator', () => screen.getByRole('button', { name: 'What is A% of B?' })],
    ['Temperature', () => screen.getByText('Formulas')],
    ['Unit Converter', () => screen.getByRole('button', { name: 'Storage (Bytes)' })],
  ])('switches to the %s tab', (tab, marker) => {
    openTab(tab);
    expect(marker()).toBeInTheDocument();
  });
});

describe('Math Evaluator tab', () => {
  const expression = () => screen.getByPlaceholderText(/^pi \* r\^2 or/);
  const type = (value: string) => fireEvent.change(expression(), { target: { value } });

  it('evaluates an expression with the default options', async () => {
    mathEval.mockResolvedValue(MathEvalResponse.create({ result: '6.2831853072', rawValue: 6.2831853072 }));
    render(<MathUnitTool />);

    type('pi * 2');

    expect(await screen.findByText('6.2831853072', {}, wait)).toBeInTheDocument();
    expect(mathEval).toHaveBeenCalledWith({ expression: 'pi * 2', variables: [], precision: 10, degrees: false });
  });

  it.each([
    ['large results', 1234567, true],
    ['negative large results', -2500000, true],
    ['small results', 42, false],
  ])('shows the exponential form only for %s', async (_name, rawValue, shown) => {
    mathEval.mockResolvedValue(MathEvalResponse.create({ result: String(rawValue), rawValue }));
    render(<MathUnitTool />);

    type('x');

    await screen.findByText(String(rawValue), {}, wait);
    const exponential = rawValue.toExponential(6);
    if (shown) expect(screen.getByText(exponential)).toBeInTheDocument();
    else expect(screen.queryByText(exponential)).not.toBeInTheDocument();
  });

  it('sends variables with a trimmed name, ignoring ones without a value', async () => {
    mathEval.mockResolvedValue(MathEvalResponse.create({ result: '12.566', rawValue: 12.566 }));
    render(<MathUnitTool />);
    expect(screen.getByText(/No variables/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add variable/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add variable/ }));
    expect(screen.queryByText(/No variables/)).not.toBeInTheDocument();
    const names = screen.getAllByPlaceholderText('name');
    const values = screen.getAllByPlaceholderText('0');

    fireEvent.change(names[0], { target: { value: ' r ' } });
    fireEvent.change(values[0], { target: { value: '2' } });
    fireEvent.change(names[1], { target: { value: 'unused' } });
    type('pi * r^2');

    await waitFor(
      () =>
        expect(mathEval).toHaveBeenLastCalledWith(
          expect.objectContaining({ expression: 'pi * r^2', variables: [{ name: 'r', value: 2 }] }),
        ),
      wait,
    );
  });

  it('removes a variable', () => {
    render(<MathUnitTool />);
    fireEvent.click(screen.getByRole('button', { name: /Add variable/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add variable/ }));
    const row = screen.getAllByPlaceholderText('name')[0].parentElement as HTMLElement;

    fireEvent.click(within(row).getByRole('button'));

    expect(screen.getAllByPlaceholderText('name')).toHaveLength(1);
  });

  it('sends the degrees option', async () => {
    mathEval.mockResolvedValue(MathEvalResponse.create({ result: '0.7071', rawValue: 0.7071 }));
    render(<MathUnitTool />);
    type('sin(45)');
    await waitFor(() => expect(mathEval).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(screen.getByRole('checkbox'));

    await waitFor(() => expect(mathEval).toHaveBeenLastCalledWith(expect.objectContaining({ degrees: true })), wait);
  });

  it.each([
    ['above the maximum', '99', 15],
    ['below the minimum', '0', 1],
    ['within range', '4', 4],
  ])('clamps precision %s', (_name, typed, expected) => {
    render(<MathUnitTool />);
    const precision = screen.getByRole('spinbutton');

    fireEvent.change(precision, { target: { value: typed } });

    expect(precision).toHaveValue(expected);
  });

  describe('function reference', () => {
    const open = () => fireEvent.click(screen.getByRole('button', { name: /function reference/ }));

    it('toggles the reference panel', () => {
      render(<MathUnitTool />);
      expect(screen.queryByText('Trig')).not.toBeInTheDocument();

      open();
      expect(screen.getByText('Trig')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /▲ Hide function reference/ })).toBeInTheDocument();

      open();
      expect(screen.queryByText('Trig')).not.toBeInTheDocument();
    });

    it.each([
      ['an empty expression', '', 'sqrt(x)', 'sqrt(x)'],
      ['an expression that is already complete', 'x', 'sin(x)', 'x sin(x)'],
      ['an expression ending with an open parenthesis', 'max(', 'abs(x)', 'max(abs(x)'],
    ])('inserts a function into %s', (_name, initial, fn, expected) => {
      render(<MathUnitTool />);
      type(initial);
      open();

      fireEvent.click(screen.getByText(fn));

      expect(expression()).toHaveValue(expected);
    });
  });

  it('copies the result', async () => {
    mathEval.mockResolvedValue(MathEvalResponse.create({ result: '42', rawValue: 42 }));
    render(<MathUnitTool />);
    type('6 * 7');
    await screen.findByText('42', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('42'));
  });

  it.each([
    ['the backend error', () => mathEval.mockResolvedValue(MathEvalResponse.create({ error: 'division by zero' })), 'division by zero'],
    ['the failure when the request is rejected', () => mathEval.mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    render(<MathUnitTool />);

    type('1/0');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });

  it('does not call the backend for a blank expression', async () => {
    render(<MathUnitTool />);

    type('   ');
    await settle();

    expect(mathEval).not.toHaveBeenCalled();
  });
});

describe('% Calculator tab', () => {
  const [PCT_X_OF_Y, PCT_WHAT, PCT_CHANGE, PCT_REVERSE] = [
    PercentMode.PCT_X_OF_Y,
    PercentMode.PCT_WHAT,
    PercentMode.PCT_CHANGE,
    PercentMode.PCT_REVERSE,
  ];
  const fill = (a: string, b: string) => {
    const [first, second] = screen.getAllByRole('spinbutton');
    fireEvent.change(first, { target: { value: a } });
    fireEvent.change(second, { target: { value: b } });
  };

  it.each([
    ['What is A% of B?', PCT_X_OF_Y, ['Percent (A)', 'Value (B)']],
    ['A is what % of B?', PCT_WHAT, ['Value (A)', 'Total (B)']],
    ['% change from A to B', PCT_CHANGE, ['From (A)', 'To (B)']],
    ['A is B% of what?', PCT_REVERSE, ['Value (A)', 'Percent (B)']],
  ])('"%s" relabels the inputs and sends its mode', async (label, mode, [labelA, labelB]) => {
    percentageCalc.mockResolvedValue(PercentageResponse.create({ result: 5, formatted: '5', formula: 'f' }));
    openTab('% Calculator');

    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(screen.getByText(labelA)).toBeInTheDocument();
    expect(screen.getByText(labelB)).toBeInTheDocument();
    fill('10', '200');

    await waitFor(() => expect(percentageCalc).toHaveBeenCalledWith({ mode, a: 10, b: 200 }), wait);
  });

  it('shows the result, its description and the formula', async () => {
    percentageCalc.mockResolvedValue(PercentageResponse.create({ result: 20, formatted: '10% of 200 is 20', formula: '200 × 10 / 100' }));
    openTab('% Calculator');

    fill('10', '200');

    expect(await screen.findByText('10% of 200 is 20', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('Formula: 200 × 10 / 100')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it.each([
    ['an integer unchanged', 20, '20'],
    ['a fraction trimmed to six decimals', 33.333333333, '33.333333'],
    ['trailing zeros removed', 12.5, '12.5'],
  ])('formats %s', async (_name, result, expected) => {
    percentageCalc.mockResolvedValue(PercentageResponse.create({ result, formatted: 'desc', formula: 'f' }));
    openTab('% Calculator');

    fill('1', '2');

    expect(await screen.findByText(expected, {}, wait)).toBeInTheDocument();
  });

  it.each([
    ['A is what % of B?', true],
    ['% change from A to B', true],
    ['What is A% of B?', false],
    ['A is B% of what?', false],
  ])('"%s" shows a percent sign: %s', async (label, shown) => {
    percentageCalc.mockResolvedValue(PercentageResponse.create({ result: 25, formatted: 'desc', formula: 'f' }));
    openTab('% Calculator');
    fireEvent.click(screen.getByRole('button', { name: label }));

    fill('1', '4');

    await screen.findByText('desc', {}, wait);
    if (shown) expect(screen.getByText('%', { selector: 'span.text-xl' })).toBeInTheDocument();
    else expect(screen.queryByText('%', { selector: 'span.text-xl' })).not.toBeInTheDocument();
  });

  it.each([
    ['the first value is missing', '', '5'],
    ['the second value is missing', '5', ''],
  ])('does not call the backend when %s', async (_name, a, b) => {
    openTab('% Calculator');

    fill(a, b);
    await settle();

    expect(percentageCalc).not.toHaveBeenCalled();
  });

  it('copies the result', async () => {
    percentageCalc.mockResolvedValue(PercentageResponse.create({ result: 20, formatted: 'desc', formula: 'f' }));
    openTab('% Calculator');
    fill('10', '200');
    await screen.findByText('desc', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('20'));
  });

  it.each([
    ['the backend error', () => percentageCalc.mockResolvedValue(PercentageResponse.create({ error: 'B must not be zero' })), 'B must not be zero'],
    ['the failure when the request is rejected', () => percentageCalc.mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('% Calculator');

    fill('1', '0');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('Temperature tab', () => {
  const value = () => screen.getByRole('spinbutton');
  const type = (v: string) => fireEvent.change(value(), { target: { value: v } });

  it('converts to all three scales', async () => {
    tempConvert.mockResolvedValue(TempConvertResponse.create({ celsius: 100, fahrenheit: 212, kelvin: 373.15 }));
    openTab('Temperature');

    type('100');

    expect(await screen.findByText('212', {}, wait)).toBeInTheDocument();
    expect(tempConvert).toHaveBeenCalledWith({ value: 100, fromUnit: 'c' });
    expect(screen.getByText('373.15')).toBeInTheDocument();
    expect(screen.getByText('Celsius')).toBeInTheDocument();
    expect(screen.getByText('Fahrenheit')).toBeInTheDocument();
    expect(screen.getByText('Kelvin')).toBeInTheDocument();
  });

  it.each([
    ['fixed-point values without trailing zeros', 37.5, '37.5'],
    ['whole numbers', 100, '100'],
    ['zero', 0, '0'],
    ['negative numbers', -40, '-40'],
    ['very large values in exponential form', 12345678, '1.2346e+7'],
    ['very small values in exponential form', 0.00001, '1.0000e-5'],
  ])('formats %s', async (_name, celsius, expected) => {
    tempConvert.mockResolvedValue(TempConvertResponse.create({ celsius, fahrenheit: 1.5, kelvin: 2.5 }));
    openTab('Temperature');

    type('1');

    expect(await screen.findByText(expected, {}, wait)).toBeInTheDocument();
  });

  it.each([
    ['Fahrenheit (°F)', 'f'],
    ['Kelvin (K)', 'k'],
  ])('converts from %s', async (label, unit) => {
    tempConvert.mockResolvedValue(TempConvertResponse.create({ celsius: 0, fahrenheit: 32, kelvin: 273.15 }));
    openTab('Temperature');
    type('32');
    await waitFor(() => expect(tempConvert).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: unit } });

    await waitFor(() => expect(tempConvert).toHaveBeenLastCalledWith({ value: 32, fromUnit: unit }), wait);
    expect(screen.getByRole('option', { name: label })).toBeInTheDocument();
  });

  it('copies a value', async () => {
    tempConvert.mockResolvedValue(TempConvertResponse.create({ celsius: 100, fahrenheit: 212, kelvin: 373.15 }));
    openTab('Temperature');
    type('100');
    await screen.findByText('212', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[1]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('212'));
  });

  it('does not call the backend without a value', async () => {
    openTab('Temperature');

    type('');
    await settle();

    expect(tempConvert).not.toHaveBeenCalled();
  });

  it.each([
    ['the backend error', () => tempConvert.mockResolvedValue(TempConvertResponse.create({ error: 'below absolute zero' })), 'below absolute zero'],
    ['the failure when the request is rejected', () => tempConvert.mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('Temperature');

    type('-500');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('Unit Converter tab', () => {
  const results = UnitConvertResponse.create({
    results: [
      { unit: 'm', label: 'Meter', value: 5, formatted: '5' },
      { unit: 'km', label: 'Kilometer', value: 0.005, formatted: '0.005' },
      { unit: 'ft', label: 'Foot', value: 16.4042, formatted: '16.4042' },
    ],
  });
  const type = (v: string) => fireEvent.change(screen.getByRole('spinbutton'), { target: { value: v } });
  const table = () => within(screen.getByRole('table'));

  it('converts across the category and lists every unit', async () => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');

    type('5');

    expect(await screen.findByText('Kilometer', {}, wait)).toBeInTheDocument();
    expect(unitConvert).toHaveBeenCalledWith({ value: 5, fromUnit: 'm', category: UnitCategory.UNIT_LENGTH });
    expect(screen.getByText('3 units')).toBeInTheDocument();
    expect(table().getByText('16.4042')).toBeInTheDocument();
  });

  it.each([
    ['Storage (Bytes)', 'MB', UnitCategory.UNIT_BYTES],
    ['Length', 'm', UnitCategory.UNIT_LENGTH],
    ['Mass / Weight', 'kg', UnitCategory.UNIT_MASS],
    ['Area', 'm²', UnitCategory.UNIT_AREA],
    ['Volume', 'l', UnitCategory.UNIT_VOLUME],
    ['Speed', 'km/h', UnitCategory.UNIT_SPEED],
  ])('switching to %s selects %s and sends the category', async (label, defaultUnit, category) => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');

    fireEvent.click(screen.getByRole('button', { name: label }));

    expect(screen.getByRole('combobox')).toHaveValue(defaultUnit);
    type('2');
    await waitFor(() => expect(unitConvert).toHaveBeenLastCalledWith({ value: 2, fromUnit: defaultUnit, category }), wait);
  });

  it('uses the chosen source unit', async () => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');
    type('5');
    await waitFor(() => expect(unitConvert).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'km' } });

    await waitFor(() => expect(unitConvert).toHaveBeenLastCalledWith(expect.objectContaining({ fromUnit: 'km' })), wait);
  });

  it('clears previous results when the category changes', async () => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');
    type('5');
    await screen.findByText('Kilometer', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: 'Mass / Weight' }));

    expect(screen.queryByText('Kilometer')).not.toBeInTheDocument();
  });

  it.each([
    ['a unit symbol', 'km', ['Kilometer']],
    ['a label, ignoring case', 'FOOT', ['Foot']],
    ['nothing', 'zzz', []],
  ])('filters by %s', async (_name, query, expected) => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');
    type('5');
    await screen.findByText('Kilometer', {}, wait);

    fireEvent.change(screen.getByPlaceholderText('Filter units…'), { target: { value: query } });

    ['Meter', 'Kilometer', 'Foot'].forEach((label) => {
      if (expected.includes(label)) expect(screen.getByText(label)).toBeInTheDocument();
      else expect(screen.queryByText(label)).not.toBeInTheDocument();
    });
    expect(screen.getByText(`${expected.length} unit${expected.length === 1 ? '' : 's'}`)).toBeInTheDocument();
  });

  it('copies a converted value', async () => {
    unitConvert.mockResolvedValue(results);
    openTab('Unit Converter');
    type('5');
    await screen.findByText('Kilometer', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[1]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0.005'));
  });

  it('does not call the backend without a value', async () => {
    openTab('Unit Converter');

    type('');
    await settle();

    expect(unitConvert).not.toHaveBeenCalled();
  });

  it.each([
    ['the backend error', () => unitConvert.mockResolvedValue(UnitConvertResponse.create({ error: 'unknown unit' })), 'unknown unit'],
    ['the failure when the request is rejected', () => unitConvert.mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('Unit Converter');

    type('5');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});
