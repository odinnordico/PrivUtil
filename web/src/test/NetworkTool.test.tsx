import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NetworkTool } from '../components/NetworkTool';
import { client } from '../lib/client';
import {
  ChmodResponse,
  Ipv4ConvertResponse,
  Ipv4RangeResponse,
  PortResponse,
  MacResponse,
} from '../proto/proto/privutil';
import { deferred, installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: {
    chmodCalc: vi.fn(),
    ipv4Convert: vi.fn(),
    ipv4RangeExpand: vi.fn(),
    generatePort: vi.fn(),
    generateMac: vi.fn(),
  },
}));

const chmodCalc = client.chmodCalc as unknown as Mock;
const ipv4Convert = client.ipv4Convert as unknown as Mock;
const ipv4RangeExpand = client.ipv4RangeExpand as unknown as Mock;
const generatePort = client.generatePort as unknown as Mock;
const generateMac = client.generateMac as unknown as Mock;

const wait = { timeout: 2000 };
const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));

let writeText: Mock;

// The server echoes the permission bits back, and the tab syncs its checkboxes from them,
// so the default mock must describe 755 or the mount-time response would reset the UI.
const rwxr = {
  ownerRead: true, ownerWrite: true, ownerExecute: true,
  groupRead: true, groupWrite: false, groupExecute: true,
  otherRead: true, otherWrite: false, otherExecute: true,
};
const mode755 = ChmodResponse.create({
  octal: '755', symbolic: 'rwxr-xr-x', value: 493, description: 'Owner can do everything', ...rwxr,
});

beforeEach(() => {
  vi.resetAllMocks();
  chmodCalc.mockResolvedValue(mode755);
  ipv4Convert.mockResolvedValue(Ipv4ConvertResponse.create({}));
  ipv4RangeExpand.mockResolvedValue(Ipv4RangeResponse.create({}));
  generatePort.mockResolvedValue(PortResponse.create({}));
  generateMac.mockResolvedValue(MacResponse.create({}));
  writeText = installClipboard();
});

const openTab = (name: string) => {
  const view = render(<NetworkTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

describe('NetworkTool', () => {
  it.each([
    ['chmod', () => screen.getByPlaceholderText('octal "755" or symbolic "rwxr-xr-x"')],
    ['IPv4 Convert', () => screen.getByPlaceholderText(/^192\.168\.1\.1/)],
    ['IPv4 Range', () => screen.getByPlaceholderText('10.0.0.255')],
    ['Port Gen', () => screen.getByText('Exclude system ports (0–1023)')],
    ['MAC Gen', () => screen.getByPlaceholderText('00:1A:2B')],
  ])('switches to the %s tab', (tab, marker) => {
    openTab(tab);
    expect(marker()).toBeInTheDocument();
  });
});

describe('chmod tab', () => {
  // DOM order: owner r/w/x, group r/w/x, other r/w/x, then setuid, setgid, sticky.
  const checkboxes = () => screen.getAllByRole('checkbox');
  const textInput = () => screen.getByPlaceholderText('octal "755" or symbolic "rwxr-xr-x"');

  it('calculates the default 755 mode on mount', async () => {
    render(<NetworkTool />);

    expect(await screen.findByText('rwxr-xr-x', {}, wait)).toBeInTheDocument();
    expect(chmodCalc).toHaveBeenCalledWith({ input: '755' });
    expect(screen.getByText('Octal')).toBeInTheDocument();
    expect(screen.getByText('Symbolic')).toBeInTheDocument();
    expect(screen.getByText('Owner can do everything')).toBeInTheDocument();
  });

  it('shows a fallback when the mode grants no permissions', async () => {
    chmodCalc.mockResolvedValue(ChmodResponse.create({ octal: '000', symbolic: '---------' }));
    render(<NetworkTool />);

    expect(await screen.findByText('No permissions', {}, wait)).toBeInTheDocument();
  });

  it('shows the permission digit of each class', async () => {
    render(<NetworkTool />);
    await screen.findByText('rwxr-xr-x', {}, wait);

    expect(screen.getAllByText('5')).toHaveLength(2);
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it.each([
    ['owner read', 0, '355'],
    ['owner write', 1, '555'],
    ['owner execute', 2, '655'],
    ['group read', 3, '715'],
    ['group write', 4, '775'],
    ['group execute', 5, '745'],
    ['other read', 6, '751'],
    ['other write', 7, '757'],
    ['other execute', 8, '754'],
    ['setuid', 9, '4755'],
    ['setgid', 10, '2755'],
    ['sticky', 11, '1755'],
  ])('toggling %s requests %s', async (_name, index, octal) => {
    render(<NetworkTool />);
    await waitFor(() => expect(chmodCalc).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(checkboxes()[index]);

    await waitFor(() => expect(chmodCalc).toHaveBeenLastCalledWith({ input: octal }), wait);
  });

  it('combines the special bits into the leading digit', async () => {
    render(<NetworkTool />);
    await waitFor(() => expect(chmodCalc).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(checkboxes()[9]);
    fireEvent.click(checkboxes()[10]);
    fireEvent.click(checkboxes()[11]);

    await waitFor(() => expect(chmodCalc).toHaveBeenLastCalledWith({ input: '7755' }), wait);
  });

  it('syncs the checkboxes and clears the text field from the server response', async () => {
    render(<NetworkTool />);
    await screen.findByText('rwxr-xr-x', {}, wait);
    chmodCalc.mockResolvedValue(
      ChmodResponse.create({
        octal: '644', symbolic: 'rw-r--r--', value: 420, description: 'Typical file',
        ownerRead: true, ownerWrite: true, groupRead: true, otherRead: true,
      }),
    );

    fireEvent.change(textInput(), { target: { value: ' 644 ' } });

    await screen.findByText('rw-r--r--', {}, wait);
    expect(chmodCalc).toHaveBeenLastCalledWith({ input: '644' });
    expect(checkboxes()[1]).toBeChecked();
    expect(checkboxes()[2]).not.toBeChecked();
    expect(checkboxes()[5]).not.toBeChecked();
    expect(textInput()).toHaveValue(' 644 ');

    fireEvent.click(checkboxes()[2]);
    expect(textInput()).toHaveValue('');
  });

  it('debounces rapid input into one request', async () => {
    render(<NetworkTool />);
    await waitFor(() => expect(chmodCalc).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(textInput(), { target: { value: '6' } });
    fireEvent.change(textInput(), { target: { value: '64' } });
    fireEvent.change(textInput(), { target: { value: '644' } });
    await waitFor(() => expect(chmodCalc).toHaveBeenLastCalledWith({ input: '644' }), wait);

    expect(chmodCalc).toHaveBeenCalledTimes(2);
  });

  it('does not query for blank text', async () => {
    render(<NetworkTool />);
    await waitFor(() => expect(chmodCalc).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(textInput(), { target: { value: '   ' } });
    await settle();

    expect(chmodCalc).toHaveBeenCalledTimes(1);
  });

  it('copies the octal and symbolic forms', async () => {
    render(<NetworkTool />);
    await screen.findByText('rwxr-xr-x', {}, wait);
    const [octal, symbolic] = screen.getAllByRole('button', { name: /Copy/ });

    fireEvent.click(octal);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('755'));
    fireEvent.click(symbolic);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('rwxr-xr-x'));
  });

  it.each([
    ['the backend error', () => chmodCalc.mockResolvedValue(ChmodResponse.create({ error: 'invalid mode' })), 'invalid mode'],
    ['a generic message when the request is rejected', () => chmodCalc.mockRejectedValue(new Error('boom')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    render(<NetworkTool />);

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('Octal')).not.toBeInTheDocument();
  });
});

describe('IPv4 Convert tab', () => {
  const converted = Ipv4ConvertResponse.create({
    dotted: '192.168.1.1',
    decimal: '3232235777',
    hex: '0xC0A80101',
    binary: '11000000.10101000.00000001.00000001',
  });
  const input = () => screen.getByPlaceholderText(/^192\.168\.1\.1/);

  it('converts to every representation', async () => {
    ipv4Convert.mockResolvedValue(converted);
    openTab('IPv4 Convert');

    fireEvent.change(input(), { target: { value: ' 3232235777 ' } });

    expect(await screen.findByText('0xC0A80101', {}, wait)).toBeInTheDocument();
    expect(ipv4Convert).toHaveBeenCalledWith({ input: '3232235777' });
    ['Dotted Decimal', 'Decimal Integer', 'Hexadecimal', 'Binary'].forEach((label) =>
      expect(screen.getByText(label)).toBeInTheDocument(),
    );
    expect(screen.getByText('192.168.1.1')).toBeInTheDocument();
    expect(screen.getByText('11000000.10101000.00000001.00000001')).toBeInTheDocument();
  });

  it('shows a dash for an empty representation', async () => {
    ipv4Convert.mockResolvedValue(Ipv4ConvertResponse.create({ ...converted, binary: '' }));
    openTab('IPv4 Convert');

    fireEvent.change(input(), { target: { value: '192.168.1.1' } });

    expect(await screen.findByText('—', {}, wait)).toBeInTheDocument();
  });

  it('debounces rapid typing into one request', async () => {
    ipv4Convert.mockResolvedValue(converted);
    openTab('IPv4 Convert');

    fireEvent.change(input(), { target: { value: '1' } });
    fireEvent.change(input(), { target: { value: '10.0.0.1' } });
    await screen.findByText('0xC0A80101', {}, wait);

    expect(ipv4Convert).toHaveBeenCalledTimes(1);
    expect(ipv4Convert).toHaveBeenCalledWith({ input: '10.0.0.1' });
  });

  it('clears the result without a request when the input is emptied', async () => {
    ipv4Convert.mockResolvedValue(converted);
    openTab('IPv4 Convert');
    fireEvent.change(input(), { target: { value: '192.168.1.1' } });
    await screen.findByText('0xC0A80101', {}, wait);

    fireEvent.change(input(), { target: { value: '  ' } });

    expect(screen.queryByText('0xC0A80101')).not.toBeInTheDocument();
    await settle();
    expect(ipv4Convert).toHaveBeenCalledTimes(1);
  });

  it('copies a representation', async () => {
    ipv4Convert.mockResolvedValue(converted);
    openTab('IPv4 Convert');
    fireEvent.change(input(), { target: { value: '192.168.1.1' } });
    await screen.findByText('0xC0A80101', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[2]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0xC0A80101'));
  });

  it.each([
    ['the backend error', () => ipv4Convert.mockResolvedValue(Ipv4ConvertResponse.create({ error: 'not an IPv4 address' })), 'not an IPv4 address'],
    ['a generic message when the request is rejected', () => ipv4Convert.mockRejectedValue(new Error('boom')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('IPv4 Convert');

    fireEvent.change(input(), { target: { value: 'nope' } });

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('IPv4 Range tab', () => {
  const start = () => screen.getByPlaceholderText('10.0.0.0');
  const end = () => screen.getByPlaceholderText('10.0.0.255');
  const range = (from: string, to: string) => {
    fireEvent.change(start(), { target: { value: from } });
    fireEvent.change(end(), { target: { value: to } });
  };
  const small = Ipv4RangeResponse.create({
    addresses: ['10.0.0.1', '10.0.0.2', '10.0.0.3'],
    cidrs: ['10.0.0.1/32', '10.0.0.2/31'],
    total: 3,
  });

  it('expands a small range into CIDR blocks and individual addresses', async () => {
    ipv4RangeExpand.mockResolvedValue(small);
    openTab('IPv4 Range');

    range(' 10.0.0.1 ', '10.0.0.3');

    expect(await screen.findByText('Individual IPs (3)', {}, wait)).toBeInTheDocument();
    expect(ipv4RangeExpand).toHaveBeenCalledWith({ start: '10.0.0.1', end: '10.0.0.3' });
    expect(screen.getByText('Total IPs')).toBeInTheDocument();
    expect(screen.getByText('CIDR Summary')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '10.0.0.2/31' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '10.0.0.2' })).toBeInTheDocument();
  });

  it('explains that large ranges are not listed individually', async () => {
    ipv4RangeExpand.mockResolvedValue(Ipv4RangeResponse.create({ cidrs: ['10.0.0.0/16'], total: 65536 }));
    openTab('IPv4 Range');

    range('10.0.0.0', '10.0.255.255');

    const total = (65536).toLocaleString();
    expect(await screen.findByText(`Range contains ${total} IPs — individual listing capped at 256. Use the CIDR summary above.`, {}, wait)).toBeInTheDocument();
    expect(screen.queryByText(/Individual IPs/)).not.toBeInTheDocument();
  });

  it.each([
    ['the start is missing', '', '10.0.0.3'],
    ['the end is missing', '10.0.0.1', ''],
  ])('does not query when %s', async (_name, from, to) => {
    openTab('IPv4 Range');

    range(from, to);
    await settle(100);

    expect(ipv4RangeExpand).not.toHaveBeenCalled();
  });

  it('clears the result when a field is emptied', async () => {
    ipv4RangeExpand.mockResolvedValue(small);
    openTab('IPv4 Range');
    range('10.0.0.1', '10.0.0.3');
    await screen.findByText('Individual IPs (3)', {}, wait);

    fireEvent.change(end(), { target: { value: '' } });

    expect(screen.queryByText('Individual IPs (3)')).not.toBeInTheDocument();
  });

  it('copies a CIDR block, an address and the whole list', async () => {
    ipv4RangeExpand.mockResolvedValue(small);
    openTab('IPv4 Range');
    range('10.0.0.1', '10.0.0.3');
    await screen.findByText('Individual IPs (3)', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: '10.0.0.2/31' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('10.0.0.2/31'));
    expect(await screen.findByRole('button', { name: '✓' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '10.0.0.3' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('10.0.0.3'));

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('10.0.0.1\n10.0.0.2\n10.0.0.3'));
  });

  it.each([
    ['the backend error', () => ipv4RangeExpand.mockResolvedValue(Ipv4RangeResponse.create({ error: 'start is after end' })), 'start is after end'],
    ['a generic message when the request is rejected', () => ipv4RangeExpand.mockRejectedValue(new Error('boom')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('IPv4 Range');

    range('10.0.0.9', '10.0.0.1');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('Port Gen tab', () => {
  const generate = () => fireEvent.click(screen.getByRole('button', { name: /Generate/ }));
  const [count, min, max] = [0, 1, 2];
  const field = (i: number) => screen.getAllByRole('spinbutton')[i];

  it('generates ports with the default options', async () => {
    generatePort.mockResolvedValue(PortResponse.create({ ports: [8080, 9090, 3000] }));
    openTab('Port Gen');

    generate();

    expect(await screen.findByText('3 ports', {}, wait)).toBeInTheDocument();
    expect(generatePort).toHaveBeenCalledWith({ count: 10, min: 1024, max: 65535, excludeSystem: true });
    expect(screen.getByRole('button', { name: '8080' })).toBeInTheDocument();
  });

  it('sends the edited options', async () => {
    generatePort.mockResolvedValue(PortResponse.create({ ports: [80] }));
    openTab('Port Gen');

    fireEvent.change(field(count), { target: { value: '3' } });
    fireEvent.change(field(min), { target: { value: '0' } });
    fireEvent.change(field(max), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('checkbox'));
    generate();

    await waitFor(() => expect(generatePort).toHaveBeenCalledWith({ count: 3, min: 0, max: 1000, excludeSystem: false }), wait);
  });

  it.each([
    ['above the maximum', '500', 100],
    ['below the minimum', '0', 1],
  ])('clamps the count %s', (_name, typed, expected) => {
    openTab('Port Gen');

    fireEvent.change(field(count), { target: { value: typed } });

    expect(field(count)).toHaveValue(expected);
  });

  it('disables the button while generating', async () => {
    const pending = deferred<PortResponse>();
    generatePort.mockReturnValue(pending.promise);
    openTab('Port Gen');

    generate();
    expect(screen.getByRole('button', { name: /Generate/ })).toBeDisabled();

    pending.resolve(PortResponse.create({ ports: [1234] }));
    await screen.findByText('1 ports', {}, wait);
    expect(screen.getByRole('button', { name: /Generate/ })).toBeEnabled();
  });

  it('copies one port and the whole list', async () => {
    generatePort.mockResolvedValue(PortResponse.create({ ports: [8080, 9090] }));
    openTab('Port Gen');
    generate();
    await screen.findByText('2 ports', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: '9090' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('9090'));
    expect(await screen.findByRole('button', { name: '✓' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('8080\n9090'));
  });

  it('drops the previous ports when a later request fails', async () => {
    generatePort.mockResolvedValueOnce(PortResponse.create({ ports: [8080] }));
    openTab('Port Gen');
    generate();
    await screen.findByText('1 ports', {}, wait);
    generatePort.mockResolvedValueOnce(PortResponse.create({ error: 'min must not exceed max' }));

    generate();

    expect(await screen.findByText('min must not exceed max', {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('1 ports')).not.toBeInTheDocument();
  });

  it('shows a generic message when the request is rejected', async () => {
    generatePort.mockRejectedValue(new Error('boom'));
    openTab('Port Gen');

    generate();

    expect(await screen.findByText('Server error', {}, wait)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate/ })).toBeEnabled();
  });
});

describe('MAC Gen tab', () => {
  const generate = () => fireEvent.click(screen.getByRole('button', { name: /Generate/ }));
  const defaults = { count: 5, separator: ':', uppercase: false, oui: '', unicast: true, local: false };

  it('generates addresses with the default options', async () => {
    generateMac.mockResolvedValue(MacResponse.create({ addresses: ['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02'] }));
    openTab('MAC Gen');

    generate();

    expect(await screen.findByText('2 addresses', {}, wait)).toBeInTheDocument();
    expect(generateMac).toHaveBeenCalledWith(defaults);
    expect(screen.getByText('aa:bb:cc:dd:ee:02')).toBeInTheDocument();
  });

  it.each([
    ['the count', () => fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12' } }), { count: 12 }],
    ['the separator', () => fireEvent.change(screen.getByRole('combobox'), { target: { value: '-' } }), { separator: '-' }],
    ['an empty separator', () => fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } }), { separator: '' }],
    ['the OUI prefix', () => fireEvent.change(screen.getByPlaceholderText('00:1A:2B'), { target: { value: '00:1A:2B' } }), { oui: '00:1A:2B' }],
    ['uppercase', () => fireEvent.click(screen.getByRole('checkbox', { name: 'Uppercase' })), { uppercase: true }],
    ['unicast', () => fireEvent.click(screen.getByRole('checkbox', { name: 'Force unicast' })), { unicast: false }],
    ['locally administered', () => fireEvent.click(screen.getByRole('checkbox', { name: 'Locally administered' })), { local: true }],
  ])('sends %s', async (_name, change, expected) => {
    generateMac.mockResolvedValue(MacResponse.create({ addresses: ['x'] }));
    openTab('MAC Gen');

    change();
    generate();

    await waitFor(() => expect(generateMac).toHaveBeenCalledWith({ ...defaults, ...expected }), wait);
  });

  it.each([
    ['above the maximum', '500', 100],
    ['below the minimum', '0', 1],
  ])('clamps the count %s', (_name, typed, expected) => {
    openTab('MAC Gen');

    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: typed } });

    expect(screen.getByRole('spinbutton')).toHaveValue(expected);
  });

  it('disables the button while generating', async () => {
    const pending = deferred<MacResponse>();
    generateMac.mockReturnValue(pending.promise);
    openTab('MAC Gen');

    generate();
    expect(screen.getByRole('button', { name: /Generate/ })).toBeDisabled();

    pending.resolve(MacResponse.create({ addresses: ['aa:bb:cc:dd:ee:ff'] }));
    await screen.findByText('1 addresses', {}, wait);
    expect(screen.getByRole('button', { name: /Generate/ })).toBeEnabled();
  });

  it('copies one address and the whole list', async () => {
    generateMac.mockResolvedValue(MacResponse.create({ addresses: ['aa:aa:aa:aa:aa:01', 'aa:aa:aa:aa:aa:02'] }));
    openTab('MAC Gen');
    generate();
    await screen.findByText('2 addresses', {}, wait);
    const [all, first] = screen.getAllByRole('button', { name: /Copy/ });

    fireEvent.click(first);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('aa:aa:aa:aa:aa:01'));

    fireEvent.click(all);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('aa:aa:aa:aa:aa:01\naa:aa:aa:aa:aa:02'));
  });

  it.each([
    ['the backend error', () => generateMac.mockResolvedValue(MacResponse.create({ error: 'invalid OUI' })), 'invalid OUI'],
    ['a generic message when the request is rejected', () => generateMac.mockRejectedValue(new Error('boom')), 'Server error'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('MAC Gen');

    generate();

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});
