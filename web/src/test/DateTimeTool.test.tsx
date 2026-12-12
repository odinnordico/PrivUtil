import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DateTimeTool } from '../components/DateTimeTool';
import { client } from '../lib/client';
import {
  DateDiffResponse,
  LeapYearResponse,
  DateAddResponse,
  DateFormatResponse,
  DateInfoResponse,
} from '../proto/proto/privutil';
import { installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: {
    dateDiff: vi.fn(),
    leapYear: vi.fn(),
    dateAdd: vi.fn(),
    dateFormat: vi.fn(),
    dateInfo: vi.fn(),
  },
}));

const dateDiff = client.dateDiff as unknown as Mock;
const leapYear = client.leapYear as unknown as Mock;
const dateAdd = client.dateAdd as unknown as Mock;
const dateFormat = client.dateFormat as unknown as Mock;
const dateInfo = client.dateInfo as unknown as Mock;

const wait = { timeout: 2000 };
const TODAY = '2026-12-12';

let writeText: Mock;

beforeEach(() => {
  vi.resetAllMocks();
  // Every tab queries on mount (Diff is the default), so each method needs a well-formed default.
  dateDiff.mockResolvedValue(DateDiffResponse.create({}));
  leapYear.mockResolvedValue(LeapYearResponse.create({}));
  dateAdd.mockResolvedValue(DateAddResponse.create({}));
  dateFormat.mockResolvedValue(DateFormatResponse.create({}));
  dateInfo.mockResolvedValue(DateInfoResponse.create({}));
  // Freeze only Date so "today" is deterministic while debounce timers stay real.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
  writeText = installClipboard();
});

afterEach(() => {
  vi.useRealTimers();
});

const openTab = (name: string) => {
  const view = render(<DateTimeTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

const dateInputs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'));

const spin = (label: string) => {
  const wrap = screen.getByText(label).parentElement as HTMLElement;
  const [minus, plus] = within(wrap).getAllByRole('button');
  return { minus, plus, input: within(wrap).getByRole('spinbutton') as HTMLInputElement };
};

describe('DateTimeTool', () => {
  it.each([
    ['Date Diff', 'dateDiff'],
    ['Leap Year', 'leapYear'],
    ['Date Add/Sub', 'dateAdd'],
    ['Formats', 'dateFormat'],
    ['Date Info', 'dateInfo'],
  ])('queries the backend when the %s tab opens', async (tab, method) => {
    const mocks: Record<string, Mock> = { dateDiff, leapYear, dateAdd, dateFormat, dateInfo };
    render(<DateTimeTool />);

    fireEvent.click(screen.getByRole('button', { name: tab }));

    await waitFor(() => expect(mocks[method]).toHaveBeenCalled(), wait);
  });

  describe.each([
    ['Date Diff', () => dateDiff, (error: string) => DateDiffResponse.create({ error })],
    ['Leap Year', () => leapYear, (error: string) => LeapYearResponse.create({ error })],
    ['Date Add/Sub', () => dateAdd, (error: string) => DateAddResponse.create({ error })],
    ['Formats', () => dateFormat, (error: string) => DateFormatResponse.create({ error })],
    ['Date Info', () => dateInfo, (error: string) => DateInfoResponse.create({ error })],
  ])('%s error handling', (tab, method, errorResponse) => {
    it('shows the error returned by the backend', async () => {
      method().mockResolvedValue(errorResponse('invalid date'));
      openTab(tab);

      expect(await screen.findByText('invalid date', {}, wait)).toBeInTheDocument();
    });

    it('shows the failure when the request is rejected', async () => {
      method().mockRejectedValue(new Error('network down'));
      openTab(tab);

      expect(await screen.findByText('Error: network down', {}, wait)).toBeInTheDocument();
    });
  });
});

describe('Date Diff tab', () => {
  const diff = DateDiffResponse.create({
    years: 1, months: 2, weeks: 5, days: 3, hours: 4, minutes: 5, seconds: 6,
    totalDays: 430, totalHours: 10324, totalSecs: 37166406, negative: false, human: '1 year, 2 months, 3 days',
  });

  it('diffs today against today on mount and shows the breakdown', async () => {
    dateDiff.mockResolvedValue(diff);
    render(<DateTimeTool />);

    expect(await screen.findByText('1 year, 2 months, 3 days', {}, wait)).toBeInTheDocument();
    expect(dateDiff).toHaveBeenCalledWith({ fromDate: TODAY, toDate: TODAY });
    ['years', 'months', 'days', 'hours', 'minutes', 'seconds'].forEach((u) =>
      expect(screen.getByText(u)).toBeInTheDocument(),
    );
    expect(screen.getByText('Total days')).toBeInTheDocument();
    expect(screen.getByText('Total hours')).toBeInTheDocument();
    expect(screen.getByText('Total seconds')).toBeInTheDocument();
  });

  it.each([
    [5, '≈ 5 weeks'],
    [1, '≈ 1 week'],
  ])('pluralises %i weeks correctly', async (weeks, text) => {
    dateDiff.mockResolvedValue(DateDiffResponse.create({ ...diff, weeks }));
    render(<DateTimeTool />);

    expect(await screen.findByText(text, {}, wait)).toBeInTheDocument();
  });

  it('warns when From is after To', async () => {
    dateDiff.mockResolvedValue(DateDiffResponse.create({ ...diff, negative: true }));
    render(<DateTimeTool />);

    expect(await screen.findByText(/From is after To/, {}, wait)).toBeInTheDocument();
  });

  it('falls back to "0 seconds" when the summary is empty', async () => {
    dateDiff.mockResolvedValue(DateDiffResponse.create({ ...diff, human: '' }));
    render(<DateTimeTool />);

    expect(await screen.findByText('0 seconds', {}, wait)).toBeInTheDocument();
  });

  it('re-queries with the new dates once typing settles', async () => {
    dateDiff.mockResolvedValue(diff);
    const { container } = render(<DateTimeTool />);
    await screen.findByText('1 year, 2 months, 3 days', {}, wait);
    const [from] = dateInputs(container);

    fireEvent.change(from, { target: { value: '2025-01-01' } });
    fireEvent.change(from, { target: { value: '2025-06-01' } });

    await waitFor(() => expect(dateDiff).toHaveBeenLastCalledWith({ fromDate: '2025-06-01', toDate: TODAY }), wait);
    expect(dateDiff).toHaveBeenCalledTimes(2);
  });

  it('swaps the two dates', async () => {
    dateDiff.mockResolvedValue(diff);
    const { container } = render(<DateTimeTool />);
    const [from, to] = dateInputs(container);
    fireEvent.change(from, { target: { value: '2025-01-01' } });

    fireEvent.click(screen.getByTitle('Swap dates'));

    expect(from).toHaveValue(TODAY);
    expect(to).toHaveValue('2025-01-01');
    await waitFor(() => expect(dateDiff).toHaveBeenLastCalledWith({ fromDate: TODAY, toDate: '2025-01-01' }), wait);
  });

  it.each([
    ['Set From → today', 0],
    ['Set To → today', 1],
  ])('"%s" resets that date to today', (button, index) => {
    dateDiff.mockResolvedValue(diff);
    const { container } = render(<DateTimeTool />);
    const inputs = dateInputs(container);
    fireEvent.change(inputs[index], { target: { value: '2020-02-02' } });

    fireEvent.click(screen.getByRole('button', { name: button }));

    expect(inputs[index]).toHaveValue(TODAY);
  });

  it('copies the human readable summary', async () => {
    dateDiff.mockResolvedValue(diff);
    render(<DateTimeTool />);
    await screen.findByText('1 year, 2 months, 3 days', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[0]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('1 year, 2 months, 3 days'));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });
});

describe('Leap Year tab', () => {
  it('reports a single leap year', async () => {
    leapYear.mockResolvedValue(LeapYearResponse.create({ results: [{ year: 2024, isLeap: true }], leapCount: 1 }));
    openTab('Leap Year');

    expect(await screen.findByText('✓ Leap year (366 days)', {}, wait)).toBeInTheDocument();
    expect(leapYear).toHaveBeenCalledWith({ input: '2026' });
  });

  it('reports a single common year', async () => {
    leapYear.mockResolvedValue(LeapYearResponse.create({ results: [{ year: 2026, isLeap: false }], leapCount: 0 }));
    openTab('Leap Year');

    expect(await screen.findByText('✗ Common year (365 days)', {}, wait)).toBeInTheDocument();
  });

  it.each([
    [1, '1 leap year out of 3'],
    [2, '2 leap years out of 3'],
  ])('summarises a range with %i leap year(s)', async (leapCount, summary) => {
    leapYear.mockResolvedValue(
      LeapYearResponse.create({
        results: [
          { year: 2020, isLeap: true },
          { year: 2021, isLeap: leapCount === 2 },
          { year: 2022, isLeap: false },
        ],
        leapCount,
      }),
    );
    const { container } = openTab('Leap Year');
    fireEvent.change(screen.getByPlaceholderText(/^2024 or/), { target: { value: '2020-2022' } });

    await waitFor(() => expect(leapYear).toHaveBeenLastCalledWith({ input: '2020-2022' }), wait);
    await waitFor(() => expect(container.textContent).toContain(summary), wait);
    expect(screen.getByText('2020')).toBeInTheDocument();
    expect(screen.getAllByText('✓ Leap').length).toBe(leapCount);
    expect(screen.getAllByText('366').length).toBe(leapCount);
  });

  it('does not query for a blank input', async () => {
    leapYear.mockResolvedValue(LeapYearResponse.create({ results: [{ year: 2026, isLeap: false }], leapCount: 0 }));
    openTab('Leap Year');
    await waitFor(() => expect(leapYear).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByPlaceholderText(/^2024 or/), { target: { value: '   ' } });
    await new Promise((r) => setTimeout(r, 450));

    expect(leapYear).toHaveBeenCalledTimes(1);
  });
});

describe('Date Add/Sub tab', () => {
  const added = DateAddResponse.create({
    iso: '2027-01-12',
    isoFull: '2027-01-12T10:00:00Z',
    unix: '1799748000',
    weekday: 'Tuesday',
    dayOfYear: 12,
    isoWeek: 2,
    formatted: 'Tuesday, January 12, 2027',
  });

  it('shows the computed date and its details', async () => {
    dateAdd.mockResolvedValue(added);
    openTab('Date Add/Sub');

    expect(await screen.findByText('2027-01-12', {}, wait)).toBeInTheDocument();
    expect(dateAdd).toHaveBeenCalledWith({
      date: TODAY, years: 0, months: 0, weeks: 0, days: 0, hours: 0, minutes: 0, seconds: 0,
    });
    expect(screen.getByText('Tuesday, January 12, 2027')).toBeInTheDocument();
    expect(screen.getByText('2027-01-12T10:00:00Z')).toBeInTheDocument();
    expect(screen.getByText('1799748000')).toBeInTheDocument();
    expect(screen.getByText('Tuesday')).toBeInTheDocument();
  });

  it.each(['Years', 'Months', 'Weeks', 'Days', 'Hours', 'Minutes', 'Seconds'])(
    'adjusts the %s offset with the + / − buttons and by typing',
    async (label) => {
      dateAdd.mockResolvedValue(added);
      openTab('Date Add/Sub');
      const key = label.toLowerCase();
      const { plus, minus, input } = spin(label);

      fireEvent.click(plus);
      expect(input).toHaveValue(1);
      fireEvent.click(minus);
      fireEvent.click(minus);
      expect(input).toHaveValue(-1);
      fireEvent.change(input, { target: { value: '7' } });

      await waitFor(() => expect(dateAdd).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: 7 })), wait);
    },
  );

  it('resets every offset', async () => {
    dateAdd.mockResolvedValue(added);
    openTab('Date Add/Sub');
    fireEvent.click(spin('Days').plus);
    fireEvent.click(spin('Years').plus);

    fireEvent.click(screen.getByRole('button', { name: /Reset offsets/ }));

    expect(spin('Days').input).toHaveValue(0);
    expect(spin('Years').input).toHaveValue(0);
  });

  it('resets the base date to today', () => {
    dateAdd.mockResolvedValue(added);
    const { container } = openTab('Date Add/Sub');
    const [base] = dateInputs(container);
    fireEvent.change(base, { target: { value: '2020-02-02' } });

    fireEvent.click(screen.getByRole('button', { name: /Today/ }));

    expect(base).toHaveValue(TODAY);
  });

  it('copies the computed date', async () => {
    dateAdd.mockResolvedValue(added);
    openTab('Date Add/Sub');
    await screen.findByText('2027-01-12', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[0]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('2027-01-12'));
  });
});

describe('Formats tab', () => {
  const formats = DateFormatResponse.create({
    formats: [
      { label: 'ISO 8601', result: '2026-12-12T10:00:00Z' },
      { label: 'Unix', result: '1796205600' },
    ],
  });

  it('lists every format for the date', async () => {
    dateFormat.mockResolvedValue(formats);
    openTab('Formats');

    expect(await screen.findByText('2026-12-12T10:00:00Z', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('ISO 8601')).toBeInTheDocument();
    expect(screen.getByText('1796205600')).toBeInTheDocument();
    expect(dateFormat).toHaveBeenCalledWith({ dateStr: TODAY, timezone: 'UTC' });
  });

  it('uses "now" and the chosen timezone, defaulting to UTC when blank', async () => {
    dateFormat.mockResolvedValue(formats);
    openTab('Formats');
    await screen.findByText('ISO 8601', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: 'Use now' }));
    fireEvent.change(screen.getByPlaceholderText('UTC'), { target: { value: 'Asia/Tokyo' } });
    await waitFor(() => expect(dateFormat).toHaveBeenLastCalledWith({ dateStr: 'now', timezone: 'Asia/Tokyo' }), wait);

    fireEvent.change(screen.getByPlaceholderText('UTC'), { target: { value: '' } });
    await waitFor(() => expect(dateFormat).toHaveBeenLastCalledWith({ dateStr: 'now', timezone: 'UTC' }), wait);
  });

  it('copies a single format', async () => {
    dateFormat.mockResolvedValue(formats);
    openTab('Formats');
    await screen.findByText('ISO 8601', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[1]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('1796205600'));
  });
});

describe('Date Info tab', () => {
  const info = DateInfoResponse.create({
    weekday: 'Saturday',
    isWeekend: true,
    dayOfYear: 346,
    daysInYear: 365,
    daysLeftYear: 19,
    isoWeek: 50,
    isoYear: 2026,
    quarter: 'Q4',
    daysInMonth: 31,
    daysLeftMonth: 19,
    unixSec: 1796205600,
    zodiac: 'Sagittarius',
    season: 'Autumn',
    daysSinceEpoch: 20799,
  });

  it('shows the weekday summary, details and progress', async () => {
    dateInfo.mockResolvedValue(info);
    openTab('Date Info');

    expect(await screen.findByText('Saturday', {}, wait)).toBeInTheDocument();
    expect(dateInfo).toHaveBeenCalledWith({ date: TODAY });
    expect(screen.getByText(/Weekend · Autumn · Sagittarius/)).toBeInTheDocument();
    expect(screen.getByText('Q4')).toBeInTheDocument();
    expect(screen.getByText('W50 (2026)')).toBeInTheDocument();
    expect(screen.getByText('19 days left in year')).toBeInTheDocument();
    expect(screen.getByText('Common year')).toBeInTheDocument();
    expect(screen.getByText('since 1970-01-01')).toBeInTheDocument();
    expect(screen.getByText('95% (346/365)')).toBeInTheDocument();
    expect(screen.getByText('39% (12/31)')).toBeInTheDocument();
  });

  it('labels weekdays and leap years', async () => {
    dateInfo.mockResolvedValue(DateInfoResponse.create({ ...info, isWeekend: false, weekday: 'Monday', daysInYear: 366 }));
    openTab('Date Info');

    expect(await screen.findByText('Monday', {}, wait)).toBeInTheDocument();
    expect(screen.getByText(/Weekday · Autumn/)).toBeInTheDocument();
    expect(screen.getByText('Leap year')).toBeInTheDocument();
  });

  it('shows 0% progress when the totals are zero', async () => {
    dateInfo.mockResolvedValue(DateInfoResponse.create({ ...info, daysInYear: 0, daysInMonth: 0, dayOfYear: 0, daysLeftMonth: 0 }));
    openTab('Date Info');

    expect(await screen.findAllByText('0% (0/0)', {}, wait)).toHaveLength(2);
  });

  it('resets the date to today', async () => {
    dateInfo.mockResolvedValue(info);
    const { container } = openTab('Date Info');
    const [date] = dateInputs(container);
    fireEvent.change(date, { target: { value: '2020-02-02' } });

    fireEvent.click(screen.getByRole('button', { name: /Today/ }));

    expect(date).toHaveValue(TODAY);
    await waitFor(() => expect(dateInfo).toHaveBeenLastCalledWith({ date: TODAY }), wait);
  });
});
