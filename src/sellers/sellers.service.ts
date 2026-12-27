import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { sellers, type Seller } from '../db/schema.js';
import { UsersService } from '../users/users.service.js';
import { TrustScoreService } from './trust-score.service.js';

/**
 * Demo phone-OTP. In production this is sent via an SMS provider (Twilio/MSG91);
 * for V1 the verification step is stubbed to a fixed code and documented as such.
 */
const DEMO_OTP = '123456';

@Injectable()
export class SellersService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly users: UsersService,
    private readonly trust: TrustScoreService,
  ) {}

  async findByUserId(userId: string): Promise<Seller | undefined> {
    const rows = await this.drizzle.db
      .select()
      .from(sellers)
      .where(eq(sellers.userId, userId))
      .limit(1);
    return rows[0];
  }

  async findById(id: string): Promise<Seller | undefined> {
    const rows = await this.drizzle.db.select().from(sellers).where(eq(sellers.id, id)).limit(1);
    return rows[0];
  }

  /** Returns an ACTIVE seller for the user or throws (used to guard seller-only actions). */
  async requireActiveSeller(userId: string): Promise<Seller> {
    const seller = await this.findByUserId(userId);
    if (!seller) throw new ForbiddenException('You are not registered as a seller');
    if (seller.status !== 'ACTIVE') throw new ForbiddenException('Seller account is suspended');
    return seller;
  }

  /** Seller may only publish once phone-verified (identity gate). */
  async requirePublisher(userId: string): Promise<Seller> {
    const seller = await this.requireActiveSeller(userId);
    if (!seller.phoneVerified) {
      throw new ForbiddenException('Verify your phone before publishing listings');
    }
    return seller;
  }

  async apply(userId: string, businessName: string): Promise<Seller> {
    const existing = await this.findByUserId(userId);
    if (existing) throw new ConflictException('Already registered as a seller');

    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException('User not found');

    const [seller] = await this.drizzle.db
      .insert(sellers)
      .values({
        userId,
        businessName,
        emailVerified: true, // account email is already owned by the user
        phoneVerified: false,
        kycStatus: 'NONE',
      })
      .returning();

    await this.users.setRole(userId, 'SELLER');
    await this.trust.recompute(seller.id);
    return this.findById(seller.id) as Promise<Seller>;
  }

  async verifyPhone(userId: string, otp: string): Promise<Seller> {
    const seller = await this.requireActiveSeller(userId);
    if (otp !== DEMO_OTP) throw new BadRequestException('Invalid OTP');
    await this.drizzle.db
      .update(sellers)
      .set({ phoneVerified: true })
      .where(eq(sellers.id, seller.id));
    await this.trust.recompute(seller.id);
    return this.findById(seller.id) as Promise<Seller>;
  }

  /** Public-facing seller card (no private fields). */
  async publicProfile(id: string) {
    const seller = await this.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    return {
      id: seller.id,
      businessName: seller.businessName,
      trustScore: seller.trustScore,
      verified: { email: seller.emailVerified, phone: seller.phoneVerified },
      kycStatus: seller.kycStatus,
      status: seller.status,
      memberSince: seller.createdAt,
    };
  }
}
