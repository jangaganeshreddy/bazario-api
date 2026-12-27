import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class AiSearchDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  query!: string;

  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minPrice?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPrice?: number;
  @IsOptional() @IsEnum(['NEW', 'USED']) condition?: 'NEW' | 'USED';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) minTrust?: number;
}

export class TrackEventDto {
  @IsEnum(['VIEW', 'SEARCH', 'ADD_CART'])
  type!: 'VIEW' | 'SEARCH' | 'ADD_CART';

  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsString() @MaxLength(300) query?: string;
}
