import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FlashcardLabel } from '../labels/flashcard-label.entity';
import { LabelType } from '../labels/label.entity';
import { TOPIC_LABELS } from '../labels/label-taxonomy';

export type SuggestedTopicSource =
  | 'just_saved'
  | 'saved_words'
  | 'book'
  | 'default';

export interface SuggestedTopic {
  /** Label slug from the fixed topic list, for example "food-and-drink". */
  topic: string;
  /** Display name, for example "Food and drink". */
  name: string;
  /** Where this topic came from; the client words the reason. */
  source: SuggestedTopicSource;
  /** Saved words in this topic (only for `saved_words`). */
  count?: number;
  /** Most recent save in this topic (only for `saved_words`). */
  lastSavedAt?: string;
  /** The word just saved (only for `just_saved`). */
  seedWord?: string;
  /** The book the topic was taken from (only for `book`). */
  bookId?: string;
}

export interface SuggestedTopicsResponse {
  topics: SuggestedTopic[];
}

export const DEFAULT_TOPIC_LIMIT = 6;

/** Shown to learners with too few labelled words to fill the list. */
export const DEFAULT_TOPICS = [
  'travel',
  'food-and-drink',
  'work',
  'daily-life',
  'shopping',
  'health',
] as const;

export function topicDisplayName(topic: string): string {
  const spaced = topic.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface TopicCount {
  topic: string;
  count: number;
  lastSavedAt?: string;
}

export interface MergeInput {
  justSaved: { topics: string[]; seedWord: string } | null;
  savedWords: TopicCount[];
  book: { topic: string; bookId: string } | null;
  limit: number;
}

const KNOWN_TOPICS = new Set<string>(TOPIC_LABELS);

/**
 * Order: the word just saved, the learner's own saves, the book they save
 * into, then defaults. The first source wins when a topic appears twice.
 */
export function mergeSuggestedTopics(input: MergeInput): SuggestedTopic[] {
  const result: SuggestedTopic[] = [];
  const seen = new Set<string>();
  const add = (
    topic: string,
    extra: Partial<SuggestedTopic> & {
      source: SuggestedTopicSource;
    },
  ) => {
    if (result.length >= input.limit) return;
    if (!KNOWN_TOPICS.has(topic) || seen.has(topic)) return;
    seen.add(topic);
    result.push({ topic, name: topicDisplayName(topic), ...extra });
  };

  for (const topic of input.justSaved?.topics ?? []) {
    add(topic, { source: 'just_saved', seedWord: input.justSaved?.seedWord });
  }
  for (const row of input.savedWords) {
    add(row.topic, {
      source: 'saved_words',
      count: row.count,
      lastSavedAt: row.lastSavedAt,
    });
  }
  if (input.book) {
    add(input.book.topic, { source: 'book', bookId: input.book.bookId });
  }
  for (const topic of DEFAULT_TOPICS) {
    add(topic, { source: 'default' });
  }
  return result;
}

interface TopicCountRow {
  topic: string;
  count: string;
  lastSavedAt: Date | string | null;
}

@Injectable()
export class SuggestedTopicsService {
  constructor(
    @InjectRepository(FlashcardLabel)
    private readonly flashcardLabels: Repository<FlashcardLabel>,
  ) {}

  async getSuggestedTopics(
    userId: string,
    options: { seedWord?: string; bookId?: string; limit?: number } = {},
  ): Promise<SuggestedTopicsResponse> {
    const limit = options.limit ?? DEFAULT_TOPIC_LIMIT;
    const seedWord = options.seedWord?.trim();

    const [justSavedTopics, savedWords, bookTopics] = await Promise.all([
      seedWord ? this.topicsOfWord(userId, seedWord) : Promise.resolve([]),
      this.topicCounts(userId, undefined, limit),
      options.bookId
        ? this.topicCounts(userId, options.bookId, 1)
        : Promise.resolve([]),
    ]);

    return {
      topics: mergeSuggestedTopics({
        justSaved:
          seedWord && justSavedTopics.length > 0
            ? { topics: justSavedTopics, seedWord }
            : null,
        savedWords,
        book:
          options.bookId && bookTopics.length > 0
            ? { topic: bookTopics[0].topic, bookId: options.bookId }
            : null,
        limit,
      }),
    };
  }

  /** Topic labels of one of the learner's own saved words. */
  private async topicsOfWord(userId: string, word: string): Promise<string[]> {
    const rows = await this.baseQuery(userId)
      .andWhere('LOWER(card.word) = :word', { word: word.toLowerCase() })
      .select('label.normalizedName', 'topic')
      .addSelect('COUNT(*)', 'count')
      .addSelect('MAX(card.createdAt)', 'lastSavedAt')
      .groupBy('label.normalizedName')
      .getRawMany<TopicCountRow>();
    return rows.map((row) => row.topic);
  }

  /** Topic labels ranked by how many of the learner's cards carry them. */
  private async topicCounts(
    userId: string,
    bookId: string | undefined,
    limit: number,
  ): Promise<TopicCount[]> {
    const query = this.baseQuery(userId)
      .select('label.normalizedName', 'topic')
      .addSelect('COUNT(*)', 'count')
      .addSelect('MAX(card.createdAt)', 'lastSavedAt')
      .groupBy('label.normalizedName')
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy('MAX(card.createdAt)', 'DESC')
      .limit(limit);
    if (bookId) query.andWhere('card.bookId = :bookId', { bookId });

    const rows = await query.getRawMany<TopicCountRow>();
    return rows.map((row) => ({
      topic: row.topic,
      count: Number(row.count),
      lastSavedAt: row.lastSavedAt
        ? new Date(row.lastSavedAt).toISOString()
        : undefined,
    }));
  }

  /** Only the learner's own topic labels on the learner's own cards. */
  private baseQuery(userId: string) {
    return this.flashcardLabels
      .createQueryBuilder('link')
      .innerJoin('link.label', 'label')
      .innerJoin('link.flashcard', 'card')
      .where('label.userId = :userId', { userId })
      .andWhere('card.userId = :userId', { userId })
      .andWhere('label.type = :type', { type: LabelType.TOPIC });
  }
}
