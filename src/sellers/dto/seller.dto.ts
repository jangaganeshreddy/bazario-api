import { IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

export class ApplySellerDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  businessName!: string;
}

export class VerifyPhoneDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be 6 digits' })
  @Length(6, 6)
  otp!: string;
}
