import {
  IMAGE_RETRY_AFTER_MS,
  WordSuggestionImagesService,
} from './word-suggestion-images.service';

describe('WordSuggestionImagesService', () => {
  const row = (
    normalizedWord: string,
    extra: Record<string, unknown> = {},
  ) => ({
    normalizedWord,
    imageUrl: null,
    imageCheckedAt: null,
    ...extra,
  });

  function setup(rows: unknown[], known: unknown = null) {
    const repo = {
      find: jest.fn().mockResolvedValue(rows),
      findOne: jest.fn().mockResolvedValue(known),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const images = { findPexelsPhoto: jest.fn() };
    const managed = { normalizeExternalUrl: jest.fn() };
    const service = new WordSuggestionImagesService(
      repo as never,
      images as never,
      managed as never,
    );
    return { service, repo, images, managed };
  }

  it('copies a Pexels photo into shared storage and saves credit for the word', async () => {
    const { service, repo, images, managed } = setup([row('bacon')]);
    images.findPexelsPhoto.mockResolvedValue({
      url: 'https://images.pexels.com/photos/1/bacon.jpeg',
      source: 'pexels',
      author: 'Jane Doe',
      sourceUrl: 'https://www.pexels.com/photo/1/',
    });
    managed.normalizeExternalUrl.mockResolvedValue({
      fileUrl:
        'https://bucket.s3.ap-southeast-1.amazonaws.com/flashcard-images/shared/h.webp',
      objectKey: 'flashcard-images/shared/h.webp',
    });

    await service.fillImages('user-1', ['bacon']);

    expect(managed.normalizeExternalUrl).toHaveBeenCalledWith(
      'shared',
      'https://images.pexels.com/photos/1/bacon.jpeg',
      'flashcard',
    );
    const [where, patch] = repo.update.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(where.normalizedWord).toBe('bacon');
    expect(patch).toMatchObject({
      imageUrl:
        'https://bucket.s3.ap-southeast-1.amazonaws.com/flashcard-images/shared/h.webp',
      imageKey: 'flashcard-images/shared/h.webp',
      imageSource: 'pexels',
      imageCredit: 'Jane Doe',
      imageSourceUrl: 'https://www.pexels.com/photo/1/',
    });
    expect(patch.imageCheckedAt).toBeInstanceOf(Date);
  });

  it('reuses a photo another user already has without calling Pexels', async () => {
    const known = {
      imageUrl: 'https://cdn/x.webp',
      imageKey: 'k',
      imageSource: 'pexels',
      imageCredit: 'Sam',
      imageSourceUrl: 'https://p/1',
    };
    const { service, repo, images, managed } = setup([row('age')], known);

    await service.fillImages('user-2', ['age']);

    expect(images.findPexelsPhoto).not.toHaveBeenCalled();
    expect(managed.normalizeExternalUrl).not.toHaveBeenCalled();
    expect((repo.update.mock.calls as unknown[][])[0][1]).toMatchObject({
      imageUrl: 'https://cdn/x.webp',
      imageCredit: 'Sam',
    });
  });

  it('remembers a word with no photo so it is not searched again', async () => {
    const { service, repo, images, managed } = setup([row('above')]);
    images.findPexelsPhoto.mockResolvedValue(undefined);

    await service.fillImages('user-1', ['above']);

    expect(managed.normalizeExternalUrl).not.toHaveBeenCalled();
    const patch = (repo.update.mock.calls as unknown[][])[0][1] as Record<
      string,
      unknown
    >;
    expect(patch.imageUrl).toBeNull();
    expect(patch.imageCheckedAt).toBeInstanceOf(Date);
  });

  it('leaves the word unchecked when the download fails, so it is retried', async () => {
    const { service, repo, images, managed } = setup([row('drill')]);
    images.findPexelsPhoto.mockResolvedValue({
      url: 'https://images.pexels.com/photos/2/drill.jpeg',
      source: 'pexels',
    });
    managed.normalizeExternalUrl.mockRejectedValue(
      new Error('Could not download'),
    );

    await expect(
      service.fillImages('user-1', ['drill']),
    ).resolves.toBeUndefined();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('skips words that have a photo or were checked recently, and retries old misses', async () => {
    const day = 24 * 60 * 60 * 1000;
    const { service, images } = setup([
      row('has', { imageUrl: 'https://cdn/has.webp' }),
      row('recent', { imageCheckedAt: new Date(Date.now() - day) }),
      row('old', {
        imageCheckedAt: new Date(Date.now() - IMAGE_RETRY_AFTER_MS - day),
      }),
    ]);
    images.findPexelsPhoto.mockResolvedValue(undefined);

    await service.fillImages('user-1', ['has', 'recent', 'old']);

    expect(images.findPexelsPhoto).toHaveBeenCalledTimes(1);
    expect(images.findPexelsPhoto).toHaveBeenCalledWith('old');
  });
});
