import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type {
  TopicVocabularySuggestion,
  TopicVocabularySuggestionResponse,
} from './words.service';
import { WordSuggestion, WordSuggestionStatus } from './word-suggestion.entity';

export interface SavedTopicSuggestion extends TopicVocabularySuggestion {
  id: string;
  status: WordSuggestionStatus;
}

export const normalizeSuggestedWord = (word: string) =>
  word.trim().toLowerCase();

@Injectable()
export class WordSuggestionsService {
  constructor(
    @InjectRepository(WordSuggestion)
    private readonly suggestions: Repository<WordSuggestion>,
  ) {}

  /**
   * Keeps what was generated for this user. A word they already have keeps its
   * status, so a saved or dismissed word never comes back as new.
   */
  async saveGenerated(
    userId: string,
    response: TopicVocabularySuggestionResponse,
  ): Promise<
    TopicVocabularySuggestionResponse & {
      suggestions: SavedTopicSuggestion[];
    }
  > {
    const unique = new Map<string, TopicVocabularySuggestion>();
    for (const item of response.suggestions) {
      const key = normalizeSuggestedWord(item.word ?? '');
      if (key && !unique.has(key)) unique.set(key, item);
    }

    if (unique.size === 0) return { ...response, suggestions: [] };

    await this.suggestions
      .createQueryBuilder()
      .insert()
      .into(WordSuggestion)
      .values(
        [...unique.entries()].map(([normalizedWord, item]) => ({
          userId,
          topic: response.topic.slice(0, 100),
          level: response.level ?? null,
          word: item.word.trim(),
          normalizedWord,
          partOfSpeech: item.partOfSpeech ?? null,
          definition: item.definition ?? null,
          translation: item.translation ?? null,
          example: item.example ?? null,
          exampleTranslation: item.exampleTranslation ?? null,
        })),
      )
      .orIgnore()
      .execute();

    const rows = await this.suggestions.find({
      where: { userId, normalizedWord: In([...unique.keys()]) },
    });
    const byWord = new Map(rows.map((row) => [row.normalizedWord, row]));

    return {
      ...response,
      suggestions: [...unique.entries()].flatMap(([key, item]) => {
        const row = byWord.get(key);
        return row ? [{ ...item, id: row.id, status: row.status }] : [];
      }),
    };
  }

  list(
    userId: string,
    status: WordSuggestionStatus = WordSuggestionStatus.NEW,
    limit = 12,
  ): Promise<WordSuggestion[]> {
    return this.suggestions.find({
      where: { userId, status },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async updateStatus(
    userId: string,
    id: string,
    status: WordSuggestionStatus,
  ): Promise<WordSuggestion> {
    const suggestion = await this.suggestions.findOne({
      where: { id, userId },
    });
    if (!suggestion) throw new NotFoundException('Suggestion not found');
    suggestion.status = status;
    return this.suggestions.save(suggestion);
  }
}
