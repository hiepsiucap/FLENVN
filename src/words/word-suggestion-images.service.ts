import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { FlashcardImageService } from '../flashcards/flashcard-image.service';
import { ManagedImageService } from '../uploads/managed-image.service';
import { WordSuggestion } from './word-suggestion.entity';

/** A word with no photo is searched for again only after this long. */
export const IMAGE_RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const CONCURRENCY = 4;
/** Photos are shared by everyone, so they live outside any one user's folder. */
const SHARED_FOLDER_OWNER = 'shared';

type ImagePatch = Pick<
  WordSuggestion,
  | 'imageUrl'
  | 'imageKey'
  | 'imageSource'
  | 'imageCredit'
  | 'imageSourceUrl'
  | 'imageCheckedAt'
>;

@Injectable()
export class WordSuggestionImagesService {
  private readonly logger = new Logger(WordSuggestionImagesService.name);

  constructor(
    @InjectRepository(WordSuggestion)
    private readonly suggestions: Repository<WordSuggestion>,
    private readonly images: FlashcardImageService,
    private readonly managedImages: ManagedImageService,
  ) {}

  /**
   * Gives each of this user's new suggestions a photo. A word already
   * photographed for anyone is reused; otherwise one Pexels photo is copied into
   * our storage. Never throws: a failed lookup is simply tried again later.
   */
  async fillImages(userId: string, normalizedWords: string[]): Promise<void> {
    try {
      const words = [...new Set(normalizedWords)];
      if (!words.length) return;

      const rows = await this.suggestions.find({
        where: { userId, normalizedWord: In(words) },
      });
      const retryBefore = Date.now() - IMAGE_RETRY_AFTER_MS;
      const pending = [
        ...new Set(
          rows
            .filter(
              (row) =>
                !row.imageUrl &&
                (!row.imageCheckedAt ||
                  row.imageCheckedAt.getTime() < retryBefore),
            )
            .map((row) => row.normalizedWord),
        ),
      ];

      for (let i = 0; i < pending.length; i += CONCURRENCY) {
        await Promise.all(
          pending.slice(i, i + CONCURRENCY).map((word) => this.fillWord(word)),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Suggestion images failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private async fillWord(word: string): Promise<void> {
    try {
      const patch =
        (await this.reuse(word)) ?? (await this.fetchAndStore(word));
      if (!patch) return;
      await this.suggestions.update(
        { normalizedWord: word, imageUrl: IsNull() },
        patch,
      );
    } catch (error) {
      // Leave the word unchecked so the next generation tries again.
      this.logger.warn(
        `No image stored for "${word}": ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private async reuse(word: string): Promise<ImagePatch | undefined> {
    const known = await this.suggestions.findOne({
      where: { normalizedWord: word, imageUrl: Not(IsNull()) },
    });
    if (!known) return undefined;
    return {
      imageUrl: known.imageUrl,
      imageKey: known.imageKey,
      imageSource: known.imageSource,
      imageCredit: known.imageCredit,
      imageSourceUrl: known.imageSourceUrl,
      imageCheckedAt: new Date(),
    };
  }

  private async fetchAndStore(word: string): Promise<ImagePatch> {
    const photo = await this.images.findPexelsPhoto(word);
    if (!photo) {
      return {
        imageUrl: null,
        imageKey: null,
        imageSource: null,
        imageCredit: null,
        imageSourceUrl: null,
        imageCheckedAt: new Date(),
      };
    }
    const stored = await this.managedImages.normalizeExternalUrl(
      SHARED_FOLDER_OWNER,
      photo.url,
      'flashcard',
    );
    return {
      imageUrl: stored.fileUrl,
      imageKey: stored.objectKey,
      imageSource: 'pexels',
      imageCredit: photo.author?.slice(0, 255) ?? null,
      imageSourceUrl: photo.sourceUrl?.slice(0, 1000) ?? null,
      imageCheckedAt: new Date(),
    };
  }
}
