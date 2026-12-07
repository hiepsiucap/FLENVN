import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBedrockLabelSource1723290000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "flashcard_labels_source_enum" ADD VALUE IF NOT EXISTS 'bedrock'`,
    );
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot remove an enum value without rebuilding the type.
    // Retain the value and its provenance when rolling the application back.
  }
}
