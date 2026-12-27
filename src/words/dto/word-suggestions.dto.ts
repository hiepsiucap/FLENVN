import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { WordSuggestionStatus } from '../word-suggestion.entity';

export class ListWordSuggestionsDto {
  @ApiPropertyOptional({
    enum: WordSuggestionStatus,
    default: WordSuggestionStatus.NEW,
  })
  @IsOptional()
  @IsEnum(WordSuggestionStatus)
  status?: WordSuggestionStatus;

  @ApiPropertyOptional({ default: 12, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class UpdateWordSuggestionDto {
  @ApiProperty({ enum: WordSuggestionStatus })
  @IsEnum(WordSuggestionStatus)
  status!: WordSuggestionStatus;
}
