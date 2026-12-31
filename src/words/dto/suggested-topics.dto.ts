import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class SuggestedTopicsQueryDto {
  @ApiPropertyOptional({
    description:
      'A word the learner just saved. Its topic is offered first. Ignored when the learner does not own the word or it has no topic label yet.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  seedWord?: string;

  @ApiPropertyOptional({
    description:
      'The book the learner saves into. Its dominant topic is offered after the learner’s own saves.',
  })
  @IsOptional()
  @IsUUID()
  bookId?: string;

  @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}
