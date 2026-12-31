import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { User } from '../users/user.entity';
import { AutocompleteWordDto } from './dto/autocomplete-word.dto';
import { CorrectTextDto } from './dto/correct-text.dto';
import { ExplainWordInContextDto } from './dto/explain-word-in-context.dto';
import { SuggestWordDto } from './dto/suggest-word.dto';
import { SearchVocabularyDto } from './dto/search-vocabulary.dto';
import { SuggestTopicVocabularyDto } from './dto/suggest-topic-vocabulary.dto';
import { SuggestedTopicsQueryDto } from './dto/suggested-topics.dto';
import { SuggestedTopicsService } from './suggested-topics.service';
import {
  ListWordSuggestionsDto,
  UpdateWordSuggestionDto,
} from './dto/word-suggestions.dto';
import { WordSuggestionImagesService } from './word-suggestion-images.service';
import {
  normalizeSuggestedWord,
  WordSuggestionsService,
} from './word-suggestions.service';
import {
  TextCorrectionResponse,
  TopicVocabularySuggestionResponse,
  WordAutocompleteResponse,
  WordSuggestionResponse,
  WordsService,
} from './words.service';

@ApiTags('Words')
@ApiBearerAuth('jwt-auth')
@Controller('words')
@UseGuards(JwtAuthGuard)
export class WordsController {
  constructor(
    private readonly wordsService: WordsService,
    private readonly wordSuggestions: WordSuggestionsService,
    private readonly suggestionImages: WordSuggestionImagesService,
    private readonly suggestedTopics: SuggestedTopicsService,
  ) {}

  @Get('autocomplete')
  autocomplete(
    @Query() dto: AutocompleteWordDto,
  ): Promise<WordAutocompleteResponse> {
    return this.wordsService.autocompleteWords(dto);
  }

  @Post('correct')
  correct(@Body() dto: CorrectTextDto): Promise<TextCorrectionResponse> {
    return this.wordsService.correctText(dto);
  }

  @Post('suggest-topic')
  async suggestTopicVocabulary(
    @CurrentUser() user: User,
    @Body() dto: SuggestTopicVocabularyDto,
  ): Promise<TopicVocabularySuggestionResponse> {
    const generated = await this.wordsService.suggestTopicVocabulary(dto);
    const saved = await this.wordSuggestions.saveGenerated(user.id, generated);
    // Photos are added after the reply so the first load stays fast.
    void this.suggestionImages.fillImages(
      user.id,
      saved.suggestions.map((item) => normalizeSuggestedWord(item.word)),
    );
    return saved;
  }

  @Get('suggested-topics')
  @ApiOperation({
    summary:
      'Topics to offer the learner, with where each one came from (just saved, saved words, book, default)',
  })
  getSuggestedTopics(
    @CurrentUser() user: User,
    @Query() query: SuggestedTopicsQueryDto,
  ) {
    return this.suggestedTopics.getSuggestedTopics(user.id, query);
  }

  @Get('suggestions')
  listSuggestions(
    @CurrentUser() user: User,
    @Query() dto: ListWordSuggestionsDto,
  ) {
    return this.wordSuggestions.list(user.id, dto.status, dto.limit);
  }

  @Patch('suggestions/:id')
  updateSuggestion(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWordSuggestionDto,
  ) {
    return this.wordSuggestions.updateStatus(user.id, id, dto.status);
  }

  @Get('suggest')
  suggest(
    @CurrentUser() user: User,
    @Query() dto: SuggestWordDto,
  ): Promise<WordSuggestionResponse> {
    return this.wordsService.suggestWord(user.id, dto);
  }

  @Post('vocabulary-search')
  @HttpCode(HttpStatus.OK)
  searchVocabulary(
    @CurrentUser() user: User,
    @Body() dto: SearchVocabularyDto,
  ) {
    return this.wordsService.searchVocabulary(user.id, dto);
  }

  @Post('explain-in-context')
  @HttpCode(HttpStatus.OK)
  explainInContext(
    @CurrentUser() user: User,
    @Body() dto: ExplainWordInContextDto,
  ) {
    return this.wordsService.explainWordInContext(user.id, dto);
  }
}
