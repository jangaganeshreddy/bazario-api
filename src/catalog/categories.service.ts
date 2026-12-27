import { Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { categories, type Category } from '../db/schema.js';

@Injectable()
export class CategoriesService {
  constructor(private readonly drizzle: DrizzleService) {}

  list(): Promise<Category[]> {
    return this.drizzle.db.select().from(categories).orderBy(asc(categories.name));
  }

  async findById(id: string): Promise<Category | undefined> {
    const rows = await this.drizzle.db
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .limit(1);
    return rows[0];
  }

  async requireById(id: string): Promise<Category> {
    const cat = await this.findById(id);
    if (!cat) throw new NotFoundException('Category not found');
    return cat;
  }
}
