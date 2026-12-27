import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  message!: string;
}

export class ListingDraftDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  hint!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;
}
