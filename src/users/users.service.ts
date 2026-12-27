import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { users, type NewUser, type User } from '../db/schema.js';

@Injectable()
export class UsersService {
  constructor(private readonly drizzle: DrizzleService) {}

  async findByEmail(email: string): Promise<User | undefined> {
    const rows = await this.drizzle.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);
    return rows[0];
  }

  async findById(id: string): Promise<User | undefined> {
    const rows = await this.drizzle.db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0];
  }

  async create(data: NewUser): Promise<User> {
    const [row] = await this.drizzle.db
      .insert(users)
      .values({ ...data, email: data.email.toLowerCase() })
      .returning();
    return row;
  }

  async setRole(id: string, role: User['role']): Promise<void> {
    await this.drizzle.db.update(users).set({ role }).where(eq(users.id, id));
  }
}
