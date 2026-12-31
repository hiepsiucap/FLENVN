import {
  DEFAULT_TOPICS,
  mergeSuggestedTopics,
  SuggestedTopicsService,
  topicDisplayName,
} from './suggested-topics.service';

describe('mergeSuggestedTopics', () => {
  const base = { justSaved: null, savedWords: [], book: null, limit: 6 };

  it('gives a learner with no labelled words the default topics', () => {
    const topics = mergeSuggestedTopics(base);

    expect(topics.map((t) => t.topic)).toEqual([...DEFAULT_TOPICS]);
    expect(topics.every((t) => t.source === 'default')).toBe(true);
  });

  it('orders just saved, saved words, book, then defaults', () => {
    const topics = mergeSuggestedTopics({
      justSaved: { topics: ['finance'], seedWord: 'receipt' },
      savedWords: [
        { topic: 'travel', count: 14, lastSavedAt: '2026-12-30T00:00:00.000Z' },
        { topic: 'health', count: 3 },
      ],
      book: { topic: 'work', bookId: 'book-1' },
      limit: 6,
    });

    expect(topics.map((t) => [t.topic, t.source])).toEqual([
      ['finance', 'just_saved'],
      ['travel', 'saved_words'],
      ['health', 'saved_words'],
      ['work', 'book'],
      ['food-and-drink', 'default'],
      ['daily-life', 'default'],
    ]);
    expect(topics[0].seedWord).toBe('receipt');
    expect(topics[1].count).toBe(14);
    expect(topics[3].bookId).toBe('book-1');
  });

  it('keeps the first source when a topic appears twice', () => {
    const topics = mergeSuggestedTopics({
      justSaved: { topics: ['travel'], seedWord: 'visa' },
      savedWords: [{ topic: 'travel', count: 9 }],
      book: { topic: 'travel', bookId: 'book-1' },
      limit: 3,
    });

    expect(topics.filter((t) => t.topic === 'travel')).toHaveLength(1);
    expect(topics[0].source).toBe('just_saved');
  });

  it('respects the limit', () => {
    const topics = mergeSuggestedTopics({ ...base, limit: 2 });
    expect(topics).toHaveLength(2);
  });

  it('ignores topics that are not in the fixed list', () => {
    const topics = mergeSuggestedTopics({
      ...base,
      savedWords: [{ topic: 'my-custom-label', count: 5 }],
    });

    expect(topics.map((t) => t.topic)).not.toContain('my-custom-label');
  });

  it('writes display names from the slug', () => {
    expect(topicDisplayName('food-and-drink')).toBe('Food and drink');
    expect(topicDisplayName('daily-life')).toBe('Daily life');
  });
});

describe('SuggestedTopicsService', () => {
  function build(rowsByCall: Array<Array<Record<string, unknown>>>) {
    let call = 0;
    const where: Array<[string, unknown]> = [];
    const query: Record<string, jest.Mock> = {};
    for (const name of [
      'innerJoin',
      'select',
      'addSelect',
      'groupBy',
      'orderBy',
      'addOrderBy',
      'limit',
    ]) {
      query[name] = jest.fn().mockReturnValue(query);
    }
    const record = (clause: string, params?: unknown) => {
      where.push([clause, params]);
      return query;
    };
    query.where = jest.fn(record);
    query.andWhere = jest.fn(record);
    query.getRawMany = jest.fn(() => Promise.resolve(rowsByCall[call++] ?? []));
    const repository = { createQueryBuilder: jest.fn(() => query) };
    return {
      service: new SuggestedTopicsService(repository as never),
      where,
    };
  }

  it('returns the learner’s most-saved topic first with its count', async () => {
    const { service } = build([
      [
        { topic: 'travel', count: '14', lastSavedAt: '2026-12-30T00:00:00Z' },
        { topic: 'health', count: '3', lastSavedAt: null },
      ],
    ]);

    const result = await service.getSuggestedTopics('user-1');

    expect(result.topics[0]).toMatchObject({
      topic: 'travel',
      name: 'Travel',
      source: 'saved_words',
      count: 14,
    });
    expect(result.topics).toHaveLength(6);
  });

  it('puts the topic of the word just saved first', async () => {
    const { service } = build([
      [{ topic: 'finance', count: '1', lastSavedAt: null }],
      [{ topic: 'travel', count: '14', lastSavedAt: null }],
    ]);

    const result = await service.getSuggestedTopics('user-1', {
      seedWord: ' Receipt ',
    });

    expect(result.topics[0]).toMatchObject({
      topic: 'finance',
      source: 'just_saved',
      seedWord: 'Receipt',
    });
    expect(result.topics[1].topic).toBe('travel');
  });

  it('scopes every query to the learner', async () => {
    const { service, where } = build([[]]);

    await service.getSuggestedTopics('user-1');

    const userClauses = where.filter(([clause]) => clause.includes('userId'));
    expect(userClauses.length).toBeGreaterThanOrEqual(2);
    expect(
      userClauses.every(
        ([, p]) =>
          (p as { userId: string }).userId === 'user-1' || p === undefined,
      ),
    ).toBe(true);
  });

  it('falls back to defaults when nothing is labelled', async () => {
    const { service } = build([]);

    const result = await service.getSuggestedTopics('user-1', {
      seedWord: 'unknown',
    });

    expect(result.topics.every((t) => t.source === 'default')).toBe(true);
  });
});
