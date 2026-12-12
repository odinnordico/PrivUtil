import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EncodingCryptoTool } from '../components/EncodingCryptoTool';
import { client } from '../lib/client';
import {
  HmacResponse,
  OtpResponse,
  OtpValidateResponse,
  UlidResponse,
  CaesarResponse,
  TextEncodeResponse,
  MorseResponse,
  BasicAuthResponse,
} from '../proto/proto/privutil';

vi.mock('../lib/client', () => ({
  client: {
    hmacGenerate: vi.fn(),
    otpGenerate: vi.fn(),
    otpValidate: vi.fn(),
    ulidGenerate: vi.fn(),
    caesarCipher: vi.fn(),
    textEncode: vi.fn(),
    morseCode: vi.fn(),
    basicAuthGenerate: vi.fn(),
  },
}));

const writeText = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

const openTab = (name: string) => {
  const view = render(<EncodingCryptoTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

describe('EncodingCryptoTool', () => {
  it('renders the HMAC tab by default', () => {
    render(<EncodingCryptoTool />);
    expect(screen.getByText('Encoding & Crypto')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter your message')).toBeInTheDocument();
  });

  it.each([
    ['HMAC', () => screen.getByPlaceholderText('Enter your message')],
    ['OTP / TOTP', () => screen.getByRole('button', { name: 'Get Current Code' })],
    ['ULID', () => screen.getByText('Monotonic (ordered within same ms)')],
    ['Caesar / ROT13', () => screen.getByPlaceholderText('Enter text to cipher…')],
    ['Text Encode', () => screen.getByPlaceholderText('Enter plain text…')],
    ['Morse Code', () => screen.getByPlaceholderText('SOS')],
    ['Basic Auth', () => screen.getByPlaceholderText('admin')],
  ])('switches to the %s tab', (tab, marker) => {
    openTab(tab);
    expect(marker()).toBeInTheDocument();
  });
});

describe('text transform tabs (Caesar / Text Encode / Morse)', () => {
  const tabs = [
    {
      tab: 'Caesar / ROT13',
      placeholder: 'Enter text to cipher…',
      fn: () => client.caesarCipher as unknown as Mock,
      input: 'hello',
      ok: CaesarResponse.create({ result: 'uryyb' }),
      failed: CaesarResponse.create({ error: 'bad shift' }),
      expectedCall: { text: 'hello', shift: 13, action: 'encode' },
      output: 'uryyb',
    },
    {
      tab: 'Text Encode',
      placeholder: 'Enter plain text…',
      fn: () => client.textEncode as unknown as Mock,
      input: 'he',
      ok: TextEncodeResponse.create({ result: '68 65' }),
      failed: TextEncodeResponse.create({ error: 'bad format' }),
      expectedCall: { text: 'he', format: 'hex', action: 'encode' },
      output: '68 65',
    },
    {
      tab: 'Morse Code',
      placeholder: 'SOS',
      fn: () => client.morseCode as unknown as Mock,
      input: 'sos',
      ok: MorseResponse.create({ result: '... --- ...' }),
      failed: MorseResponse.create({ error: 'unsupported character' }),
      expectedCall: { text: 'sos', action: 'encode' },
      output: '... --- ...',
    },
  ];

  describe.each(tabs)('$tab', ({ tab, placeholder, fn, input, ok, failed, expectedCall, output }) => {
    it('sends the input to the backend and shows the output', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: input } });

      await waitFor(() => expect(fn()).toHaveBeenCalledWith(expectedCall));
      expect(await screen.findByDisplayValue(output)).toBeInTheDocument();
    });

    it('shows the error returned by the backend', async () => {
      fn().mockResolvedValue(failed);
      openTab(tab);
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: input } });

      expect(await screen.findByText(failed.error)).toBeInTheDocument();
    });

    it('shows a generic error when the request fails', async () => {
      fn().mockRejectedValue(new Error('network down'));
      openTab(tab);
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: input } });

      expect(await screen.findByText('Server error')).toBeInTheDocument();
    });

    it('clears the output when the input is emptied', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);
      const box = screen.getByPlaceholderText(placeholder);
      fireEvent.change(box, { target: { value: input } });
      await screen.findByDisplayValue(output);

      fireEvent.change(box, { target: { value: '' } });
      await waitFor(() => expect(screen.queryByDisplayValue(output)).not.toBeInTheDocument());
      expect(fn()).toHaveBeenCalledTimes(1);
    });

    it('copies the output to the clipboard', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: input } });
      await screen.findByDisplayValue(output);

      fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

      await waitFor(() => expect(writeText).toHaveBeenCalledWith(output));
      expect(await screen.findByText('Copied')).toBeInTheDocument();
    });
  });

  describe('Caesar controls', () => {
    it.each([
      ['the +3 preset', () => screen.getByRole('button', { name: '+3' }), { shift: 3, action: 'encode' }],
      ['the ROT13 preset', () => screen.getByRole('button', { name: 'ROT13' }), { shift: 13, action: 'encode' }],
      ['the decode toggle', () => screen.getByRole('button', { name: 'decode' }), { shift: 13, action: 'decode' }],
      ['the shift slider', () => screen.getByRole('slider'), { shift: 5, action: 'encode' }],
    ])('re-sends the request using %s', async (_name, control, expected) => {
      (client.caesarCipher as unknown as Mock).mockResolvedValue(CaesarResponse.create({ result: 'x' }));
      openTab('Caesar / ROT13');
      fireEvent.change(screen.getByPlaceholderText('Enter text to cipher…'), { target: { value: 'abc' } });
      await waitFor(() => expect(client.caesarCipher).toHaveBeenCalledTimes(1));

      const el = control();
      if (el.getAttribute('type') === 'range') fireEvent.change(el, { target: { value: '5' } });
      else fireEvent.click(el);

      await waitFor(() =>
        expect(client.caesarCipher).toHaveBeenLastCalledWith({ text: 'abc', ...expected }),
      );
    });
  });

  describe('Text Encode controls', () => {
    it.each(['binary', 'octal', 'decimal', 'hex'])('encodes using the %s format', async (format) => {
      (client.textEncode as unknown as Mock).mockResolvedValue(TextEncodeResponse.create({ result: 'x' }));
      openTab('Text Encode');
      fireEvent.change(screen.getByPlaceholderText('Enter plain text…'), { target: { value: 'hi' } });
      await waitFor(() => expect(client.textEncode).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole('button', { name: format }));

      await waitFor(() =>
        expect(client.textEncode).toHaveBeenLastCalledWith({ text: 'hi', format, action: 'encode' }),
      );
    });

    it('switches labels and placeholder when decoding', () => {
      openTab('Text Encode');
      fireEvent.click(screen.getByRole('button', { name: 'decode' }));

      expect(screen.getByText('Decoded Text')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter hex-encoded values separated by spaces…')).toBeInTheDocument();
    });
  });

  describe('Morse controls', () => {
    it('switches hint and labels when decoding', () => {
      openTab('Morse Code');
      expect(screen.getByText(/Supports A–Z, 0–9/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'decode' }));

      expect(screen.getByText(/Use dots and dashes separated by spaces/)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('... --- ...')).toBeInTheDocument();
    });
  });
});

describe('HMAC tab', () => {
  it('computes an HMAC and shows hex and base64 results', async () => {
    (client.hmacGenerate as unknown as Mock).mockResolvedValue(HmacResponse.create({ hex: 'abc123', base64: 'q8Ej' }));
    render(<EncodingCryptoTool />);

    fireEvent.change(screen.getByPlaceholderText('Enter your message'), { target: { value: 'hello' } });
    fireEvent.change(screen.getByPlaceholderText('Enter your secret'), { target: { value: 'key' } });

    await waitFor(() =>
      expect(client.hmacGenerate).toHaveBeenLastCalledWith({ message: 'hello', secret: 'key', algo: 'sha256' }),
    );
    expect(await screen.findByText('abc123')).toBeInTheDocument();
    expect(screen.getByText('q8Ej')).toBeInTheDocument();
  });

  it.each(['sha512', 'sha1', 'md5'])('uses the selected %s algorithm', async (algo) => {
    (client.hmacGenerate as unknown as Mock).mockResolvedValue(HmacResponse.create({ hex: 'h', base64: 'b' }));
    render(<EncodingCryptoTool />);
    fireEvent.change(screen.getByPlaceholderText('Enter your message'), { target: { value: 'm' } });
    await waitFor(() => expect(client.hmacGenerate).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: algo } });

    await waitFor(() =>
      expect(client.hmacGenerate).toHaveBeenLastCalledWith({ message: 'm', secret: '', algo }),
    );
  });

  it('shows the backend error and hides any previous result', async () => {
    (client.hmacGenerate as unknown as Mock).mockResolvedValue(HmacResponse.create({ error: 'unsupported algorithm' }));
    render(<EncodingCryptoTool />);
    fireEvent.change(screen.getByPlaceholderText('Enter your message'), { target: { value: 'm' } });

    expect(await screen.findByText('unsupported algorithm')).toBeInTheDocument();
    expect(screen.queryByText('Hex')).not.toBeInTheDocument();
  });

  it('shows a generic error when the request fails', async () => {
    (client.hmacGenerate as unknown as Mock).mockRejectedValue(new Error('boom'));
    render(<EncodingCryptoTool />);
    fireEvent.change(screen.getByPlaceholderText('Enter your message'), { target: { value: 'm' } });

    expect(await screen.findByText('Server error')).toBeInTheDocument();
  });

  it('clears the result when the message is emptied without calling the backend again', async () => {
    (client.hmacGenerate as unknown as Mock).mockResolvedValue(HmacResponse.create({ hex: 'abc123', base64: 'q8Ej' }));
    render(<EncodingCryptoTool />);
    const message = screen.getByPlaceholderText('Enter your message');
    fireEvent.change(message, { target: { value: 'm' } });
    await screen.findByText('abc123');

    fireEvent.change(message, { target: { value: '' } });

    await waitFor(() => expect(screen.queryByText('abc123')).not.toBeInTheDocument());
    expect(client.hmacGenerate).toHaveBeenCalledTimes(1);
  });

  it('does not call the backend when unmounted before the debounce fires', async () => {
    const { unmount } = render(<EncodingCryptoTool />);
    fireEvent.change(screen.getByPlaceholderText('Enter your message'), { target: { value: 'm' } });
    unmount();

    await new Promise((r) => setTimeout(r, 400));

    expect(client.hmacGenerate).not.toHaveBeenCalled();
  });
});

describe('OTP tab', () => {
  const totpOk = OtpResponse.create({
    code: '123456',
    secret: 'JBSWY3DPEHPK3PXP',
    timeRemaining: 25,
    uri: 'otpauth://totp/PrivUtil?secret=JBSWY3DPEHPK3PXP',
  });

  it('gets the current TOTP code with its URI and countdown', async () => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(totpOk);
    openTab('OTP / TOTP');

    fireEvent.click(screen.getByRole('button', { name: 'Get Current Code' }));

    expect(await screen.findByText('123456')).toBeInTheDocument();
    expect(client.otpGenerate).toHaveBeenCalledWith({
      secret: '',
      type: 'totp',
      digits: 6,
      period: 30,
      algo: 'sha1',
      counter: 0,
      generateSecret: false,
    });
    expect(screen.getByText('otpauth://totp/PrivUtil?secret=JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(screen.getByText('Expires in')).toBeInTheDocument();
    expect(screen.getByText('25s')).toBeInTheDocument();
  });

  it('counts the remaining seconds down', async () => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(totpOk);
    openTab('OTP / TOTP');
    fireEvent.click(screen.getByRole('button', { name: 'Get Current Code' }));
    await screen.findByText('25s');

    expect(await screen.findByText('24s', {}, { timeout: 2500 })).toBeInTheDocument();
  });

  it.each([
    [25, 'bg-kawa-500'],
    [8, 'bg-amber-400'],
    [3, 'bg-red-500'],
  ])('colours the countdown bar for %is remaining', async (timeRemaining, colour) => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(OtpResponse.create({ ...totpOk, timeRemaining }));
    const { container } = openTab('OTP / TOTP');
    fireEvent.click(screen.getByRole('button', { name: 'Get Current Code' }));
    await screen.findByText(`${timeRemaining}s`);

    expect(container.querySelector(`.absolute.${colour}`)).not.toBeNull();
  });

  it('generates a new secret and fills the secret field', async () => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(totpOk);
    openTab('OTP / TOTP');

    fireEvent.click(screen.getByRole('button', { name: 'New Secret' }));

    await waitFor(() => expect(screen.getByPlaceholderText('JBSWY3DPEHPK3PXP')).toHaveValue('JBSWY3DPEHPK3PXP'));
    expect(client.otpGenerate).toHaveBeenCalledWith(expect.objectContaining({ secret: '', generateSecret: true }));
  });

  it('upper-cases the typed secret', () => {
    openTab('OTP / TOTP');
    const secret = screen.getByPlaceholderText('JBSWY3DPEHPK3PXP');

    fireEvent.change(secret, { target: { value: 'abcd' } });

    expect(secret).toHaveValue('ABCD');
  });

  it('switches to HOTP, replacing the period with a counter', async () => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(
      OtpResponse.create({ code: '654321', uri: 'otpauth://hotp/x', timeRemaining: 0 }),
    );
    openTab('OTP / TOTP');
    expect(screen.getByText('Period (s)')).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'hotp' } });

    expect(screen.queryByText('Period (s)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Code' }));

    expect(await screen.findByText('654321')).toBeInTheDocument();
    expect(client.otpGenerate).toHaveBeenCalledWith(expect.objectContaining({ type: 'hotp', counter: 7 }));
    expect(screen.queryByText('Expires in')).not.toBeInTheDocument();
  });

  it('passes the selected digits, period and algorithm', async () => {
    (client.otpGenerate as unknown as Mock).mockResolvedValue(totpOk);
    openTab('OTP / TOTP');
    const [, digits, period, algo] = screen.getAllByRole('combobox');

    fireEvent.change(digits, { target: { value: '8' } });
    fireEvent.change(period, { target: { value: '60' } });
    fireEvent.change(algo, { target: { value: 'sha512' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get Current Code' }));

    await waitFor(() =>
      expect(client.otpGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ digits: 8, period: 60, algo: 'sha512' }),
      ),
    );
  });

  it.each([
    ['the backend error', () => (client.otpGenerate as unknown as Mock).mockResolvedValue(OtpResponse.create({ error: 'invalid secret' })), 'invalid secret'],
    ['a generic error when the request fails', () => (client.otpGenerate as unknown as Mock).mockRejectedValue(new Error('x')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('OTP / TOTP');

    fireEvent.click(screen.getByRole('button', { name: 'Get Current Code' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  describe('validation', () => {
    const startValidation = (code: string) => {
      openTab('OTP / TOTP');
      fireEvent.change(screen.getByPlaceholderText('JBSWY3DPEHPK3PXP'), { target: { value: 'jbswy3dp' } });
      fireEvent.click(screen.getByRole('button', { name: 'Validate' }));
      fireEvent.change(screen.getByPlaceholderText('123456'), { target: { value: code } });
      fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    };

    it.each([
      [true, 'Valid'],
      [false, '✗ Invalid'],
    ])('reports valid=%s as "%s"', async (valid, text) => {
      (client.otpValidate as unknown as Mock).mockResolvedValue(OtpValidateResponse.create({ valid }));
      startValidation('654321');

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(client.otpValidate).toHaveBeenCalledWith({
        secret: 'JBSWY3DP',
        code: '654321',
        window: 1,
        period: 30,
        algo: 'sha1',
        digits: 6,
      });
    });

    it('shows the backend error', async () => {
      (client.otpValidate as unknown as Mock).mockResolvedValue(OtpValidateResponse.create({ error: 'bad code' }));
      startValidation('1');

      expect(await screen.findByText('bad code')).toBeInTheDocument();
    });

    it('shows a generic error when the request fails', async () => {
      (client.otpValidate as unknown as Mock).mockRejectedValue(new Error('x'));
      startValidation('1');

      expect(await screen.findByText('Server error')).toBeInTheDocument();
    });

    it('hides the validation panel when Validate is toggled off', () => {
      openTab('OTP / TOTP');
      const toggle = screen.getByRole('button', { name: 'Validate' });
      fireEvent.click(toggle);
      expect(screen.getByText('Enter Code to Validate')).toBeInTheDocument();

      fireEvent.click(toggle);

      expect(screen.queryByText('Enter Code to Validate')).not.toBeInTheDocument();
    });
  });
});

describe('ULID tab', () => {
  const ulids = ['01HZX0000000000000000000A1', '01HZX0000000000000000000A2', '01HZX0000000000000000000A3'];

  it('generates ULIDs with the default options', async () => {
    (client.ulidGenerate as unknown as Mock).mockResolvedValue(UlidResponse.create({ ulids }));
    openTab('ULID');

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    expect(await screen.findByText('3 ULIDs')).toBeInTheDocument();
    ulids.forEach((u) => expect(screen.getByText(u)).toBeInTheDocument());
    expect(client.ulidGenerate).toHaveBeenCalledWith({ count: 5, monotonic: true });
  });

  it.each([
    ['clamps a count above 100 to 100', '500', 100],
    ['clamps a count below 1 to 1', '0', 1],
    ['keeps a valid count', '12', 12],
  ])('%s', (_name, typed, expected) => {
    openTab('ULID');
    const count = screen.getByRole('spinbutton');

    fireEvent.change(count, { target: { value: typed } });

    expect(count).toHaveValue(expected);
  });

  it('sends monotonic=false when the option is unchecked', async () => {
    (client.ulidGenerate as unknown as Mock).mockResolvedValue(UlidResponse.create({ ulids }));
    openTab('ULID');

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await waitFor(() => expect(client.ulidGenerate).toHaveBeenCalledWith({ count: 5, monotonic: false }));
  });

  it('copies all ULIDs, one per line', async () => {
    (client.ulidGenerate as unknown as Mock).mockResolvedValue(UlidResponse.create({ ulids }));
    openTab('ULID');
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await screen.findByText('3 ULIDs');

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[0]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ulids.join('\n')));
  });

  it('copies a single ULID', async () => {
    (client.ulidGenerate as unknown as Mock).mockResolvedValue(UlidResponse.create({ ulids }));
    openTab('ULID');
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await screen.findByText('3 ULIDs');

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[2]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ulids[1]));
  });

  it.each([
    ['the backend error', () => (client.ulidGenerate as unknown as Mock).mockResolvedValue(UlidResponse.create({ error: 'count too large' })), 'count too large'],
    ['a generic error when the request fails', () => (client.ulidGenerate as unknown as Mock).mockRejectedValue(new Error('x')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('ULID');

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('Basic Auth tab', () => {
  const ok = BasicAuthResponse.create({
    header: 'Basic YWRtaW46cHc=',
    token: 'YWRtaW46cHc=',
    decoded: 'admin:pw',
  });

  it('generates the header, token and decoded credentials', async () => {
    (client.basicAuthGenerate as unknown as Mock).mockResolvedValue(ok);
    openTab('Basic Auth');

    fireEvent.change(screen.getByPlaceholderText('admin'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'pw' } });

    await waitFor(() =>
      expect(client.basicAuthGenerate).toHaveBeenLastCalledWith({ username: 'admin', password: 'pw' }),
    );
    expect(await screen.findByText('Basic YWRtaW46cHc=')).toBeInTheDocument();
    expect(screen.getByText('YWRtaW46cHc=')).toBeInTheDocument();
    expect(screen.getByText('admin:pw')).toBeInTheDocument();
  });

  it('toggles password visibility', () => {
    openTab('Basic Auth');
    const password = screen.getByPlaceholderText('••••••••');
    expect(password).toHaveAttribute('type', 'password');

    const toggle = password.nextElementSibling as HTMLElement;
    fireEvent.click(toggle);
    expect(password).toHaveAttribute('type', 'text');

    fireEvent.click(toggle);
    expect(password).toHaveAttribute('type', 'password');
  });

  it('does not call the backend without a username', async () => {
    openTab('Basic Auth');

    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'pw' } });
    await new Promise((r) => setTimeout(r, 350));

    expect(client.basicAuthGenerate).not.toHaveBeenCalled();
  });

  it.each([
    ['the backend error', () => (client.basicAuthGenerate as unknown as Mock).mockResolvedValue(BasicAuthResponse.create({ error: 'invalid username' })), 'invalid username'],
    ['a generic error when the request fails', () => (client.basicAuthGenerate as unknown as Mock).mockRejectedValue(new Error('x')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('Basic Auth');

    fireEvent.change(screen.getByPlaceholderText('admin'), { target: { value: 'a:b' } });

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
