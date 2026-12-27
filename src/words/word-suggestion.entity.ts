import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

export enum WordSuggestionStatus {
  NEW = 'new',
  SAVED = 'saved',
  DISMISSED = 'dismissed',
}

/** A word suggested to one user, kept so it is not generated or shown twice. */
@Entity('word_suggestions')
@Index(['userId', 'normalizedWord'], { unique: true })
@Index(['userId', 'status', 'createdAt'])
@Index(['normalizedWord'])
export class WordSuggestion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: User;

  @Column({ type: 'varchar', length: 100 })
  topic!: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  level!: string | null;

  @Column({ type: 'varchar', length: 255 })
  word!: string;

  @Column({ type: 'varchar', length: 255 })
  normalizedWord!: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  partOfSpeech!: string | null;

  @Column({ type: 'text', nullable: true })
  definition!: string | null;

  @Column({ type: 'text', nullable: true })
  translation!: string | null;

  @Column({ type: 'text', nullable: true })
  example!: string | null;

  @Column({ type: 'text', nullable: true })
  exampleTranslation!: string | null;

  /** Our own copy of a stock photo for this word, shared by every user. */
  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageUrl!: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  imageKey!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  imageSource!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  imageCredit!: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageSourceUrl!: string | null;

  /** When a photo was last looked for; a word with no photo is not searched again for a while. */
  @Column({ type: 'timestamp', nullable: true })
  imageCheckedAt!: Date | null;

  @Column({ type: 'varchar', length: 20, default: WordSuggestionStatus.NEW })
  status!: WordSuggestionStatus;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
