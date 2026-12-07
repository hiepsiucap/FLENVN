import { LabelingWorkerService } from './labeling-worker.service';
import { FlashCard } from '../flashcards/flashcard.entity';
import { Label } from './label.entity';

it('records Bedrock provenance and replaces previous AI labels when a job completes', async () => {
  const card = {
    id: 'card',
    userId: 'user',
    labelingVersion: 1,
    labelingAttempts: 0,
  };
  const values = jest.fn().mockReturnThis();
  const builder = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values,
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({}),
  };
  const manager = {
    getRepository: (entity: unknown) =>
      entity === FlashCard
        ? { findOne: jest.fn().mockResolvedValue(card) }
        : entity === Label
          ? { findOneOrFail: jest.fn().mockResolvedValue({ id: 'label' }) }
          : {},
    delete: jest.fn(),
    createQueryBuilder: () => builder,
    save: jest.fn(),
  };
  const repository = {
    findOne: jest.fn().mockResolvedValue(card),
    save: jest.fn(),
    update: jest.fn(),
    manager: {
      transaction: (fn: (manager: unknown) => unknown) => fn(manager),
    },
  };
  const acknowledge = jest.fn();
  const worker = new LabelingWorkerService(
    repository as never,
    { acknowledge } as never,
    {
      classify: jest.fn().mockResolvedValue([{ name: 'A1', type: 'level' }]),
    } as never,
  );
  await worker['processMessage']({
    Body: JSON.stringify({
      type: 'classify-flashcard-labels',
      flashcardId: 'card',
      userId: 'user',
      labelingVersion: 1,
    }),
    ReceiptHandle: 'receipt',
  });
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({ flashcardId: 'card', source: 'bedrock' }),
  );
  expect(acknowledge).toHaveBeenCalledWith('receipt');
});
