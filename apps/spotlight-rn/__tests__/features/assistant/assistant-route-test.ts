import { assistantHref, parseAssistantRouteParams } from '@/features/assistant/assistant-route';

describe('assistant route game param', () => {
  it('carries the opening screen game through the route', () => {
    const href = assistantHref('scanner', ['a', 'a', 'b'], 'onepiece') as unknown as {
      params: Record<string, string>;
    };
    expect(href.params).toEqual({ source: 'scanner', cardIds: 'a,b', game: 'onepiece' });
    expect(parseAssistantRouteParams(href.params)).toEqual({
      source: 'scanner',
      cardIds: ['a', 'b'],
      threadId: null,
      game: 'onepiece',
      page: null,
      prompt: null,
      promptOrigin: 'typed',
    });
  });

  it('marks an app-written prompt (the grading button) as app_prompt', () => {
    const href = assistantHref('home', [], 'pokemon', null, 'Is my Umbreon worth grading with PSA?', 'app_prompt') as unknown as {
      params: Record<string, string>;
    };
    expect(href.params.promptOrigin).toBe('app_prompt');
    expect(parseAssistantRouteParams(href.params).promptOrigin).toBe('app_prompt');
    // A typed (search) prompt adds no param and parses as typed.
    const typed = assistantHref('home', [], 'pokemon', null, 'umbreon') as unknown as { params: Record<string, string> };
    expect(typed.params.promptOrigin).toBeUndefined();
    expect(parseAssistantRouteParams(typed.params).promptOrigin).toBe('typed');
  });

  it('carries a prompt to send as the first question', () => {
    const href = assistantHref('home', [], 'pokemon', null, '  should I grade my umbreon?  ') as unknown as {
      params: Record<string, string>;
    };
    expect(href.params).toEqual({ source: 'home', game: 'pokemon', prompt: 'should I grade my umbreon?' });
    expect(parseAssistantRouteParams(href.params).prompt).toBe('should I grade my umbreon?');
    expect(parseAssistantRouteParams({ source: 'home', prompt: '   ' }).prompt).toBeNull();
  });

  it('drops a missing or unknown game', () => {
    const href = assistantHref('home', [], null) as unknown as { params: Record<string, string> };
    expect(href.params).toEqual({ source: 'home' });
    expect(parseAssistantRouteParams({ source: 'home', game: 'chess' }).game).toBeNull();
    expect(parseAssistantRouteParams({ source: 'home' }).game).toBeNull();
  });
});
