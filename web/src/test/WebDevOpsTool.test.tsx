import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { WebDevOpsTool } from '../components/WebDevOpsTool';
import { client } from '../lib/client';
import {
  UrlParseResponse,
  UserAgentParseResponse,
  HttpStatusSearchResponse,
  MimeLookupResponse,
  DockerRunToComposeResponse,
  GitCheatSheetResponse,
} from '../proto/proto/privutil';
import { installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: {
    urlParse: vi.fn(),
    userAgentParse: vi.fn(),
    httpStatusSearch: vi.fn(),
    mimeLookup: vi.fn(),
    dockerRunToCompose: vi.fn(),
    gitCheatSheet: vi.fn(),
  },
}));

const urlParse = client.urlParse as unknown as Mock;
const userAgentParse = client.userAgentParse as unknown as Mock;
const httpStatusSearch = client.httpStatusSearch as unknown as Mock;
const mimeLookup = client.mimeLookup as unknown as Mock;
const dockerRunToCompose = client.dockerRunToCompose as unknown as Mock;
const gitCheatSheet = client.gitCheatSheet as unknown as Mock;

const wait = { timeout: 2000 };
const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));

let writeText: Mock;

beforeEach(() => {
  vi.resetAllMocks();
  // Every tab except the root queries on mount (URL is the default tab).
  urlParse.mockResolvedValue(UrlParseResponse.create({}));
  userAgentParse.mockResolvedValue(UserAgentParseResponse.create({}));
  httpStatusSearch.mockResolvedValue(HttpStatusSearchResponse.create({}));
  mimeLookup.mockResolvedValue(MimeLookupResponse.create({}));
  dockerRunToCompose.mockResolvedValue(DockerRunToComposeResponse.create({}));
  gitCheatSheet.mockResolvedValue(GitCheatSheetResponse.create({}));
  writeText = installClipboard();
});

const openTab = (name: string) => {
  const view = render(<WebDevOpsTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

const copyButtonIn = (el: HTMLElement | null) => within(el as HTMLElement).getByRole('button');

describe('WebDevOpsTool', () => {
  it.each([
    ['URL Parser', () => screen.getByPlaceholderText('https://example.com/path?key=value#fragment')],
    ['User-Agent', () => screen.getByPlaceholderText('Mozilla/5.0 ...')],
    ['HTTP Status', () => screen.getByPlaceholderText('Search code, name, or description…')],
    ['MIME Types', () => screen.getByPlaceholderText('pdf, image/png, audio, .js, font…')],
    ['Docker → Compose', () => screen.getByRole('button', { name: 'Convert to Compose' })],
    ['Git Cheat Sheet', () => screen.getByPlaceholderText('Search commands or descriptions…')],
  ])('switches to the %s tab', (tab, marker) => {
    openTab(tab);
    expect(marker()).toBeInTheDocument();
  });
});

describe('URL Parser tab', () => {
  const placeholder = 'https://example.com/path?key=value#fragment';
  const parsed = UrlParseResponse.create({
    scheme: 'https',
    username: 'user',
    password: '',
    host: 'api.example.com:8443',
    hostname: 'api.example.com',
    port: '8443',
    path: '/v1/search',
    query: 'q=hello',
    queryParams: [{ key: 'q', value: 'hello world' }, { key: 'lang', value: 'en' }],
    fragment: 'results',
    normalized: 'https://api.example.com:8443/v1/search',
    isValid: true,
  });

  it('parses the default URL on mount and lists its components', async () => {
    urlParse.mockResolvedValue(parsed);
    render(<WebDevOpsTool />);

    expect(await screen.findByText('api.example.com', {}, wait)).toBeInTheDocument();
    expect(urlParse).toHaveBeenCalledWith({
      url: 'https://user:pass@api.example.com:8443/v1/search?q=hello+world&lang=en&page=2#results',
    });
    expect(screen.getByText('Scheme')).toBeInTheDocument();
    expect(screen.getByText('8443')).toBeInTheDocument();
    expect(screen.getByText('/v1/search')).toBeInTheDocument();
  });

  it('omits components that are empty', async () => {
    urlParse.mockResolvedValue(parsed);
    render(<WebDevOpsTool />);
    await screen.findByText('api.example.com');

    expect(screen.queryByText('Password')).not.toBeInTheDocument();
    expect(screen.getByText('Username')).toBeInTheDocument();
  });

  it('lists query parameters with a count', async () => {
    urlParse.mockResolvedValue(parsed);
    render(<WebDevOpsTool />);

    expect(await screen.findByText('Query Parameters (2)', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('hello world')).toBeInTheDocument();
    expect(screen.getByText('lang')).toBeInTheDocument();
  });

  it('omits the query section when there are no parameters', async () => {
    urlParse.mockResolvedValue(UrlParseResponse.create({ ...parsed, queryParams: [] }));
    render(<WebDevOpsTool />);
    await screen.findByText('api.example.com', {}, wait);

    expect(screen.queryByText(/Query Parameters/)).not.toBeInTheDocument();
  });

  it('shows the parse error for an invalid URL', async () => {
    urlParse.mockResolvedValue(UrlParseResponse.create({ isValid: false, error: 'missing scheme' }));
    render(<WebDevOpsTool />);

    expect(await screen.findByText('missing scheme', {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('Scheme')).not.toBeInTheDocument();
  });

  it('copies a component and a query parameter value', async () => {
    urlParse.mockResolvedValue(parsed);
    render(<WebDevOpsTool />);
    await screen.findByText('api.example.com', {}, wait);

    fireEvent.click(copyButtonIn(screen.getByText('api.example.com').closest('tr')));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('api.example.com'));

    fireEvent.click(copyButtonIn(screen.getByText('hello world').closest('tr')));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('hello world'));
  });

  it('parses a sample URL when its button is clicked', async () => {
    urlParse.mockResolvedValue(parsed);
    render(<WebDevOpsTool />);
    await screen.findByText('api.example.com', {}, wait);
    const sample = 'ftp://files.example.com/pub/downloads/archive.tar.gz';

    fireEvent.click(screen.getByRole('button', { name: `${sample.substring(0, 40)}…` }));

    expect(screen.getByPlaceholderText(placeholder)).toHaveValue(sample);
    await waitFor(() => expect(urlParse).toHaveBeenLastCalledWith({ url: sample }), wait);
  });

  it('does not query for a blank URL', async () => {
    render(<WebDevOpsTool />);
    await waitFor(() => expect(urlParse).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: '   ' } });
    await settle();

    expect(urlParse).toHaveBeenCalledTimes(1);
  });
});

describe('User-Agent tab', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const parsed = UserAgentParseResponse.create({
    browserName: 'Chrome',
    browserVersion: '120.0',
    osName: 'Windows',
    osVersion: '10',
    deviceType: 'desktop',
    engine: 'Blink',
    engineVersion: '120',
    fields: [{ label: 'Platform', value: 'Win64' }],
  });

  it('parses the default sample and shows browser, OS, device and type', async () => {
    userAgentParse.mockResolvedValue(parsed);
    openTab('User-Agent');

    expect(await screen.findByText('Chrome 120.0', {}, wait)).toBeInTheDocument();
    expect(userAgentParse).toHaveBeenCalledWith({ userAgent: chrome });
    expect(screen.getByText('Blink 120')).toBeInTheDocument();
    expect(screen.getByText('Windows 10')).toBeInTheDocument();
    expect(screen.getByText('🖥️ desktop')).toBeInTheDocument();
    expect(screen.getByText('🖥️ Desktop')).toBeInTheDocument();
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.getByText('Win64')).toBeInTheDocument();
  });

  it.each([
    ['mobile', '📱 mobile'],
    ['tablet', '📟 tablet'],
    ['bot', '🤖 bot'],
    ['desktop', '🖥️ desktop'],
    ['smart-tv', '🖥️ smart-tv'],
  ])('shows the %s device icon', async (deviceType, text) => {
    userAgentParse.mockResolvedValue(UserAgentParseResponse.create({ ...parsed, deviceType }));
    openTab('User-Agent');

    expect(await screen.findByText(text, {}, wait)).toBeInTheDocument();
  });

  it.each([
    ['a bot', { isBot: true }, '🤖 Bot'],
    ['a mobile device', { isMobile: true }, '📱 Mobile'],
    ['a desktop', {}, '🖥️ Desktop'],
  ])('labels %s', async (_name, flags, label) => {
    userAgentParse.mockResolvedValue(UserAgentParseResponse.create({ ...parsed, ...flags }));
    openTab('User-Agent');

    expect(await screen.findByText(label, {}, wait)).toBeInTheDocument();
  });

  it('shows a dash for an unknown OS and no engine line when there is no engine', async () => {
    userAgentParse.mockResolvedValue(
      UserAgentParseResponse.create({ ...parsed, osName: '', osVersion: '', engine: '', engineVersion: '' }),
    );
    openTab('User-Agent');

    expect(await screen.findByText('—', {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('Blink 120')).not.toBeInTheDocument();
  });

  it('shows the parse error and no result', async () => {
    userAgentParse.mockResolvedValue(UserAgentParseResponse.create({ error: 'unrecognised agent' }));
    openTab('User-Agent');

    expect(await screen.findByText('unrecognised agent', {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('Browser')).not.toBeInTheDocument();
  });

  it('parses a sample when its button is clicked', async () => {
    userAgentParse.mockResolvedValue(parsed);
    openTab('User-Agent');
    await screen.findByText('Chrome 120.0', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: 'curl' }));

    expect(screen.getByPlaceholderText('Mozilla/5.0 ...')).toHaveValue('curl/8.4.0');
    await waitFor(() => expect(userAgentParse).toHaveBeenLastCalledWith({ userAgent: 'curl/8.4.0' }), wait);
  });

  it('does not query for a blank user agent', async () => {
    openTab('User-Agent');
    await waitFor(() => expect(userAgentParse).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByPlaceholderText('Mozilla/5.0 ...'), { target: { value: '  ' } });
    await settle();

    expect(userAgentParse).toHaveBeenCalledTimes(1);
  });
});

describe('HTTP Status tab', () => {
  const entries = HttpStatusSearchResponse.create({
    entries: [
      { code: 200, name: 'OK', description: 'The request succeeded.', category: '2xx' },
      { code: 404, name: 'Not Found', description: 'The resource is missing.', category: '4xx' },
      { code: 999, name: 'Unclassified', description: 'Outside the known classes.', category: '9xx' },
    ],
  });

  it('lists every status code on mount', async () => {
    httpStatusSearch.mockResolvedValue(entries);
    openTab('HTTP Status');

    expect(await screen.findByText('404', {}, wait)).toBeInTheDocument();
    expect(httpStatusSearch).toHaveBeenCalledWith({ query: '', category: '' });
    expect(screen.getByText('Not Found')).toBeInTheDocument();
    expect(screen.getByText('999')).toBeInTheDocument();
  });

  it('expands and collapses a status description', async () => {
    httpStatusSearch.mockResolvedValue(entries);
    openTab('HTTP Status');
    const card = await screen.findByRole('button', { name: /404/ }, wait);
    expect(screen.queryByText('The resource is missing.')).not.toBeInTheDocument();

    fireEvent.click(card);
    expect(screen.getByText('The resource is missing.')).toBeInTheDocument();

    fireEvent.click(card);
    expect(screen.queryByText('The resource is missing.')).not.toBeInTheDocument();
  });

  it('shows one description at a time', async () => {
    httpStatusSearch.mockResolvedValue(entries);
    openTab('HTTP Status');

    fireEvent.click(await screen.findByRole('button', { name: /404/ }, wait));
    fireEvent.click(screen.getByRole('button', { name: /200/ }));

    expect(screen.getByText('The request succeeded.')).toBeInTheDocument();
    expect(screen.queryByText('The resource is missing.')).not.toBeInTheDocument();
  });

  it.each([
    ['1xx', '1xx'],
    ['2xx', '2xx'],
    ['3xx', '3xx'],
    ['4xx', '4xx'],
    ['5xx', '5xx'],
    ['All', ''],
  ])('filters by the %s category', async (label, category) => {
    httpStatusSearch.mockResolvedValue(entries);
    openTab('HTTP Status');
    fireEvent.click(screen.getByRole('button', { name: '3xx' }));

    fireEvent.click(screen.getByRole('button', { name: label }));

    await waitFor(() => expect(httpStatusSearch).toHaveBeenLastCalledWith({ query: '', category }), wait);
  });

  it('searches after typing settles', async () => {
    httpStatusSearch.mockResolvedValue(entries);
    openTab('HTTP Status');
    await waitFor(() => expect(httpStatusSearch).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByPlaceholderText('Search code, name, or description…'), { target: { value: 'teapot' } });

    await waitFor(() => expect(httpStatusSearch).toHaveBeenLastCalledWith({ query: 'teapot', category: '' }), wait);
  });
});

describe('MIME Types tab', () => {
  const entries = MimeLookupResponse.create({
    entries: [
      { mimeType: 'application/pdf', extensions: '.pdf', category: 'Application', description: 'PDF document' },
      { mimeType: 'x/mystery', extensions: '', category: 'Mystery', description: 'Unknown type' },
    ],
  });

  it('lists MIME types on mount', async () => {
    mimeLookup.mockResolvedValue(entries);
    openTab('MIME Types');

    expect(await screen.findByText('application/pdf', {}, wait)).toBeInTheDocument();
    expect(mimeLookup).toHaveBeenCalledWith({ query: '' });
    expect(screen.getByText('.pdf')).toBeInTheDocument();
    expect(screen.getByText('PDF document')).toBeInTheDocument();
    expect(screen.getByText('Mystery')).toBeInTheDocument();
  });

  it('shows a dash when a type has no extensions', async () => {
    mimeLookup.mockResolvedValue(entries);
    openTab('MIME Types');

    expect(await screen.findByText('—', {}, wait)).toBeInTheDocument();
  });

  it('searches after typing settles', async () => {
    mimeLookup.mockResolvedValue(entries);
    openTab('MIME Types');
    await waitFor(() => expect(mimeLookup).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(screen.getByPlaceholderText('pdf, image/png, audio, .js, font…'), { target: { value: 'pdf' } });

    await waitFor(() => expect(mimeLookup).toHaveBeenLastCalledWith({ query: 'pdf' }), wait);
  });

  it('copies a MIME type', async () => {
    mimeLookup.mockResolvedValue(entries);
    openTab('MIME Types');
    await screen.findByText('application/pdf', {}, wait);

    fireEvent.click(copyButtonIn(screen.getByText('application/pdf').closest('tr')));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('application/pdf'));
  });
});

describe('Docker → Compose tab', () => {
  const compose = DockerRunToComposeResponse.create({
    composeYaml: 'services:\n  web:\n    image: nginx:1.25',
    warnings: ['--rm is not supported'],
  });
  const nginx = 'docker run -d --name nginx-web --restart always -p 80:80 -p 443:443 -v /var/www:/usr/share/nginx/html nginx:1.25';
  const editor = () => screen.getByPlaceholderText('docker run -d --name myapp -p 8080:80 nginx:latest');

  it('converts the default example on mount', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    const { container } = openTab('Docker → Compose');

    await waitFor(() => expect(container.querySelector('pre')?.textContent).toBe(compose.composeYaml), wait);
    expect(dockerRunToCompose).toHaveBeenCalledWith({ command: nginx });
    expect(screen.getByText('docker-compose.yml')).toBeInTheDocument();
  });

  it('lists conversion warnings', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    openTab('Docker → Compose');

    expect(await screen.findByText('⚠ --rm is not supported', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('Warnings')).toBeInTheDocument();
  });

  it('shows an error instead of the YAML', async () => {
    dockerRunToCompose.mockResolvedValue(
      DockerRunToComposeResponse.create({ composeYaml: 'services: {}', error: 'not a docker run command' }),
    );
    const { container } = openTab('Docker → Compose');

    expect(await screen.findByText('not a docker run command', {}, wait)).toBeInTheDocument();
    expect(container.querySelector('pre')).toBeNull();
  });

  it('converts again on demand', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    openTab('Docker → Compose');
    await waitFor(() => expect(dockerRunToCompose).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(screen.getByRole('button', { name: 'Convert to Compose' }));

    await waitFor(() => expect(dockerRunToCompose).toHaveBeenCalledTimes(2), wait);
  });

  it('loads an example into the editor and converts it', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    openTab('Docker → Compose');
    await waitFor(() => expect(dockerRunToCompose).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(screen.getByRole('button', { name: 'redis with memory' }));

    expect(editor()).toHaveValue(
      'docker run -d --name redis-cache --restart always --memory 256m -p 6379:6379 redis:7-alpine',
    );
    await waitFor(
      () =>
        expect(dockerRunToCompose).toHaveBeenLastCalledWith({
          command: 'docker run -d --name redis-cache --restart always --memory 256m -p 6379:6379 redis:7-alpine',
        }),
      wait,
    );
  });

  it('does not convert a blank command', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    openTab('Docker → Compose');
    await waitFor(() => expect(dockerRunToCompose).toHaveBeenCalledTimes(1), wait);

    fireEvent.change(editor(), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Convert to Compose' }));
    await settle(100);

    expect(dockerRunToCompose).toHaveBeenCalledTimes(1);
  });

  it('copies the generated YAML', async () => {
    dockerRunToCompose.mockResolvedValue(compose);
    openTab('Docker → Compose');
    await screen.findByText('docker-compose.yml', {}, wait);

    fireEvent.click(copyButtonIn(screen.getByText('docker-compose.yml').parentElement));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(compose.composeYaml));
  });
});

describe('Git Cheat Sheet tab', () => {
  const sheet = GitCheatSheetResponse.create({
    categories: [
      {
        name: 'Branching',
        commands: [
          { command: 'git branch', description: 'List branches', examples: ['git branch -a', 'git branch -d old'] },
          { command: 'git switch', description: 'Switch branches', examples: [] },
        ],
      },
      { name: 'Tags', commands: [{ command: 'git tag', description: 'List tags', examples: [] }] },
    ],
  });

  // The category header shares its name with the filter pill, so target its title span.
  const header = (name: string) =>
    screen.getByText(name, { selector: 'span.font-semibold' }).closest('button') as HTMLElement;

  it('lists categories collapsed, with command counts', async () => {
    gitCheatSheet.mockResolvedValue(sheet);
    openTab('Git Cheat Sheet');

    expect(await screen.findByText('2 commands', {}, wait)).toBeInTheDocument();
    expect(gitCheatSheet).toHaveBeenCalledWith({ query: '', category: '' });
    expect(screen.getByText('1 commands')).toBeInTheDocument();
    expect(screen.queryByText('git branch')).not.toBeInTheDocument();
  });

  it('expands and collapses a category', async () => {
    gitCheatSheet.mockResolvedValue(sheet);
    openTab('Git Cheat Sheet');
    await screen.findByText('2 commands', {}, wait);

    fireEvent.click(header('Branching'));
    expect(screen.getByText('git branch')).toBeInTheDocument();
    expect(screen.getByText('List branches')).toBeInTheDocument();
    expect(screen.getByText('git branch -a')).toBeInTheDocument();
    expect(screen.queryByText('git tag')).not.toBeInTheDocument();

    fireEvent.click(header('Branching'));
    expect(screen.queryByText('git branch')).not.toBeInTheDocument();
  });

  it('opens every category when a search term is entered', async () => {
    gitCheatSheet.mockResolvedValue(sheet);
    openTab('Git Cheat Sheet');
    await screen.findByText('2 commands', {}, wait);

    fireEvent.change(screen.getByPlaceholderText('Search commands or descriptions…'), { target: { value: 'git' } });

    expect(await screen.findByText('git tag', {}, wait)).toBeInTheDocument();
    expect(screen.getByText('git branch')).toBeInTheDocument();
    expect(gitCheatSheet).toHaveBeenLastCalledWith({ query: 'git', category: '' });
  });

  it('auto-opens the only category when filtering by one', async () => {
    gitCheatSheet.mockResolvedValue(GitCheatSheetResponse.create({ categories: [sheet.categories[1]] }));
    openTab('Git Cheat Sheet');
    await screen.findByText('1 commands', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: 'Tags' }));

    expect(await screen.findByText('git tag', {}, wait)).toBeInTheDocument();
    expect(gitCheatSheet).toHaveBeenLastCalledWith({ query: '', category: 'Tags' });
  });

  it('returns to all categories', async () => {
    gitCheatSheet.mockResolvedValue(sheet);
    openTab('Git Cheat Sheet');
    await screen.findByText('2 commands', {}, wait);
    fireEvent.click(screen.getByRole('button', { name: 'Tags' }));

    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    await waitFor(() => expect(gitCheatSheet).toHaveBeenLastCalledWith({ query: '', category: '' }), wait);
  });

  it('copies a command and an example', async () => {
    gitCheatSheet.mockResolvedValue(sheet);
    openTab('Git Cheat Sheet');
    await screen.findByText('2 commands', {}, wait);
    fireEvent.click(header('Branching'));

    fireEvent.click(copyButtonIn(screen.getByText('git branch').parentElement));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('git branch'));

    fireEvent.click(copyButtonIn(screen.getByText('git branch -d old').parentElement));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('git branch -d old'));
  });
});
