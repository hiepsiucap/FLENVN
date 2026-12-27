import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWordSuggestionImages1723300000000 implements MigrationInterface {
  name = 'AddWordSuggestionImages1723300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "word_suggestions"
        ADD COLUMN IF NOT EXISTS "imageUrl" varchar(1000),
        ADD COLUMN IF NOT EXISTS "imageKey" varchar(500),
        ADD COLUMN IF NOT EXISTS "imageSource" varchar(20),
        ADD COLUMN IF NOT EXISTS "imageCredit" varchar(255),
        ADD COLUMN IF NOT EXISTS "imageSourceUrl" varchar(1000),
        ADD COLUMN IF NOT EXISTS "imageCheckedAt" timestamp
    `);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS "IDX_word_suggestions_normalizedWord" ON "word_suggestions" ("normalizedWord")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "IDX_word_suggestions_normalizedWord"',
    );
    await queryRunner.query(`
      ALTER TABLE "word_suggestions"
        DROP COLUMN IF EXISTS "imageCheckedAt",
        DROP COLUMN IF EXISTS "imageSourceUrl",
        DROP COLUMN IF EXISTS "imageCredit",
        DROP COLUMN IF EXISTS "imageSource",
        DROP COLUMN IF EXISTS "imageKey",
        DROP COLUMN IF EXISTS "imageUrl"
    `);
  }
}
