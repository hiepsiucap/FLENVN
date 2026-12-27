import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FlashcardsModule } from '../flashcards/flashcards.module';
import { TranslateModule } from '../translate/translate.module';
import { UploadsModule } from '../uploads/uploads.module';
import { WordsController } from './words.controller';
import { WordsExampleService } from './words-example.service';
import { WordSuggestion } from './word-suggestion.entity';
import { WordSuggestionImagesService } from './word-suggestion-images.service';
import { WordSuggestionsService } from './word-suggestions.service';
import { WordsService } from './words.service';

@Module({
  imports: [
    FlashcardsModule,
    TranslateModule,
    UploadsModule,
    TypeOrmModule.forFeature([WordSuggestion]),
  ],
  controllers: [WordsController],
  providers: [
    WordsService,
    WordsExampleService,
    WordSuggestionsService,
    WordSuggestionImagesService,
  ],
})
export class WordsModule {}
