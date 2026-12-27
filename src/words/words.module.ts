import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FlashcardsModule } from '../flashcards/flashcards.module';
import { TranslateModule } from '../translate/translate.module';
import { WordsController } from './words.controller';
import { WordsExampleService } from './words-example.service';
import { WordSuggestion } from './word-suggestion.entity';
import { WordSuggestionsService } from './word-suggestions.service';
import { WordsService } from './words.service';

@Module({
  imports: [
    FlashcardsModule,
    TranslateModule,
    TypeOrmModule.forFeature([WordSuggestion]),
  ],
  controllers: [WordsController],
  providers: [WordsService, WordsExampleService, WordSuggestionsService],
})
export class WordsModule {}
