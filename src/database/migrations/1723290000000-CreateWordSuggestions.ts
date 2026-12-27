import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateWordSuggestions1723290000000 implements MigrationInterface {
  name = 'CreateWordSuggestions1723290000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "word_suggestions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "userId" uuid NOT NULL,
        "topic" varchar(100) NOT NULL,
        "level" varchar(20),
        "word" varchar(255) NOT NULL,
        "normalizedWord" varchar(255) NOT NULL,
        "partOfSpeech" varchar(50),
        "definition" text,
        "translation" text,
        "example" text,
        "exampleTranslation" text,
        "status" varchar(20) NOT NULL DEFAULT 'new',
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "PK_word_suggestions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_word_suggestions_userId_users_id" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_word_suggestions_status" CHECK ("status" IN ('new', 'saved', 'dismissed'))
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_word_suggestions_user_word" ON "word_suggestions" ("userId", "normalizedWord")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_word_suggestions_user_status_created" ON "word_suggestions" ("userId", "status", "createdAt")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "word_suggestions"');
  }
}
