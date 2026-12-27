import { NotFoundException } from '@nestjs/common';
import { WordSuggestionStatus } from './word-suggestion.entity';
import { WordSuggestionsService } from './word-suggestions.service';
import type { TopicVocabularySuggestionResponse } from './words.service';
import { TopicVocabularyLevel } from './dto/suggest-topic-vocabulary.dto';

describe('WordSuggestionsService', () => {
  const response: TopicVocabularySuggestionResponse = {
    topic: 'travel',
    level: TopicVocabularyLevel.BEGINNER,
    targetLanguage: 'vi',
    source: 'openai',
    suggestions: [
      { word: 'Luggage', translation: 'hành lý', definition: 'Bags' },
      { word: ' luggage ', translation: 'dup' },
      { word: 'passport', translation: 'hộ chiếu', example: 'Show it.' },
      { word: '   ' },
    ],
  };

  function setup(existing: unknown[] = []) {
    const execute = jest.fn().mockResolvedValue(undefined);
    const values = jest.fn().mockReturnValue({
      orIgnore: () => ({ execute }),
    });
    const repo = {
      createQueryBuilder: jest.fn().mockReturnValue({
        insert: () => ({ into: () => ({ values }) }),
      }),
      find: jest.fn().mockResolvedValue(existing),
      findOne: jest.fn(),
      save: jest.fn((row: unknown) => Promise.resolve(row)),
    };
    return { service: new WordSuggestionsService(repo as never), repo, values };
  }

  it('stores each distinct word once for the user and keeps existing status', async () => {
    const { service, values, repo } = setup([
      {
        id: 'a',
        normalizedWord: 'luggage',
        status: WordSuggestionStatus.SAVED,
      },
      { id: 'b', normalizedWord: 'passport', status: WordSuggestionStatus.NEW },
    ]);

    const result = await service.saveGenerated('user-1', response);

    const [rows] = values.mock.calls[0] as [Record<string, unknown>[]];
    expect(rows.map((row) => row.normalizedWord)).toEqual([
      'luggage',
      'passport',
    ]);
    expect(rows[0]).toMatchObject({
      userId: 'user-1',
      topic: 'travel',
      level: 'beginner',
      translation: 'hành lý',
    });
    expect(repo.find).toHaveBeenCalledWith({
      where: { userId: 'user-1', normalizedWord: expect.anything() as never },
    });
    expect(result.suggestions).toEqual([
      expect.objectContaining({
        id: 'a',
        word: 'Luggage',
        status: WordSuggestionStatus.SAVED,
      }),
      expect.objectContaining({
        id: 'b',
        word: 'passport',
        status: WordSuggestionStatus.NEW,
      }),
    ]);
  });

  it('does not touch the database when nothing usable was generated', async () => {
    const { service, repo } = setup();
    const result = await service.saveGenerated('user-1', {
      ...response,
      suggestions: [{ word: ' ' }],
    });
    expect(result.suggestions).toEqual([]);
    expect(repo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('lists new suggestions for the user, newest first', async () => {
    const { service, repo } = setup([{ id: 'a' }]);
    await service.list('user-1');
    expect(repo.find).toHaveBeenCalledWith({
      where: { userId: 'user-1', status: WordSuggestionStatus.NEW },
      order: { createdAt: 'DESC' },
      take: 12,
    });
  });

  it("updates only the caller's suggestion and 404s otherwise", async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce({ id: 'a', status: 'new' });
    await expect(
      service.updateStatus('user-1', 'a', WordSuggestionStatus.SAVED),
    ).resolves.toMatchObject({ status: WordSuggestionStatus.SAVED });
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { id: 'a', userId: 'user-1' },
    });

    repo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.updateStatus('user-2', 'a', WordSuggestionStatus.DISMISSED),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
