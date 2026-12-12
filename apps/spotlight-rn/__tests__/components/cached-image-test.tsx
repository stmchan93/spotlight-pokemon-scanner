import { fireEvent, render, screen } from '@testing-library/react-native';

import { CachedImage } from '@/components/cached-image';
import { reportImageLoadFailure } from '@/lib/observability/image-load-failure';

jest.mock('@/lib/observability/image-load-failure', () => ({ reportImageLoadFailure: jest.fn() }));

const report = reportImageLoadFailure as jest.Mock;
const art = 'https://images.example.com/card.png';
const crop = 'file:///document/scans/a.jpg';
const image = () => screen.getByTestId('img');
const fail = () => fireEvent(image(), 'error', { error: 'Failed to load resource' });

describe('CachedImage', () => {
  beforeEach(() => report.mockClear());

  it('retries a remote image once past the cache, then shows the fallback', () => {
    render(<CachedImage fallbackUri={crop} testID="img" uri={art} />);
    fail();
    expect(image().props).toMatchObject({ cachePolicy: 'none', source: { uri: art } });
    expect(report).not.toHaveBeenCalled();
    fail();
    expect(image().props).toMatchObject({ cachePolicy: 'memory-disk', source: { uri: crop } });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('gives up without looping and only then calls onError', () => {
    const onError = jest.fn();
    render(<CachedImage fallbackUri={crop} onError={onError} testID="img" uri={art} />);
    fail();
    fail();
    expect(onError).not.toHaveBeenCalled();
    fail();
    fail();
    expect(onError).toHaveBeenCalled();
    expect(image().props.source).toEqual({ uri: crop });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('starts over when a recycled cell gets another image', () => {
    const view = render(<CachedImage testID="img" uri={art} />);
    fail();
    view.rerender(<CachedImage testID="img" uri="https://images.example.com/other.png" />);
    expect(image().props.cachePolicy).toBe('memory-disk');
  });

  it('does not retry a local file', () => {
    render(<CachedImage testID="img" uri={crop} />);
    fail();
    expect(image().props.cachePolicy).toBe('memory-disk');
    expect(report).toHaveBeenCalledTimes(1);
  });
});
