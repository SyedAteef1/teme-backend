import { Injectable, NotFoundException } from '@nestjs/common';
import { Profile } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { UpsertProfileDto } from './dto/profile.schema';

@Injectable()
export class ProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string): Promise<Profile> {
    const profile = await this.prisma.profile.findUnique({ where: { userId } });
    if (!profile) throw new NotFoundException('Profile not set');
    return profile;
  }

  /** Create or replace the caller's profile. Region/tags are normalised to lowercase. */
  upsert(userId: string, dto: UpsertProfileDto): Promise<Profile> {
    const data = {
      displayName: dto.displayName,
      techStack: dto.techStack.map((t) => t.toLowerCase()),
      role: dto.role,
      interestedIn: dto.interestedIn.map((t) => t.toLowerCase()),
      region: dto.region.toLowerCase(),
      languages: dto.languages.map((t) => t.toLowerCase()),
      // Handles keep their original casing, or null to clear.
      githubHandle: dto.githubHandle ?? null,
      xHandle: dto.xHandle ?? null,
    };
    return this.prisma.profile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }
}
