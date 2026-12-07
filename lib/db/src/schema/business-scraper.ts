import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { acquisitionStrategies } from "./acquisition-strategies";

export type BusinessScanStatus = "queued" | "running" | "completed" | "partial" | "failed" | "stopping" | "stopped" | "interrupted";
export type BusinessScanTargetStatus = "queued" | "running" | "completed" | "failed" | "stopped" | "interrupted";
export type BusinessCandidateStatus = "review" | "imported" | "dismissed";
export type BusinessScanProvider = "authorized_urls" | "openstreetmap" | "google_places";
export type BusinessSearchAreaShape = "radius" | "square";
export type BusinessSourceProvider = "authorized_url" | "openstreetmap" | "google_places";

export type BusinessCandidateAnalysis = {
  observations: string[];
  opportunities: string[];
  confidence: "low" | "medium" | "high";
  caveat: string;
};
export type BusinessCandidateSiteSignals = {
  pageTitle: string | null;
  metaDescription: string | null;
  hasH1: boolean;
  hasViewport: boolean;
  hasContactLink: boolean;
  language: string | null;
  https: boolean;
};

export const businessScraperScans = pgTable("nextform_business_scraper_scans", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  sector: text("sector").notNull(),
  niche: text("niche").notNull(),
  location: text("location").notNull(),
  acquisitionStrategyId: text("acquisition_strategy_id"),
  provider: text("provider").$type<BusinessScanProvider>().notNull().default("authorized_urls"),
  areaShape: text("area_shape").$type<BusinessSearchAreaShape>(),
  radiusMeters: integer("radius_meters"),
  maxResults: integer("max_results").notNull().default(10),
  language: text("language").$type<"it" | "es">().notNull().default("it"),
  resolvedLocation: text("resolved_location"),
  locationPrecision: text("location_precision"),
  coverageNote: text("coverage_note"),
  cacheHit: integer("cache_hit").notNull().default(0),
  status: text("status").$type<BusinessScanStatus>().notNull().default("queued"),
  targetCount: integer("target_count").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  foreignKey({
    columns: [table.userId, table.acquisitionStrategyId],
    foreignColumns: [acquisitionStrategies.userId, acquisitionStrategies.id],
    name: "nextform_business_scans_strategy_owner_fk",
  }),
  index("nextform_business_scans_user_created_idx").on(table.userId, table.createdAt),
  index("nextform_business_scans_user_status_idx").on(table.userId, table.status),
]);

export const businessScraperTargets = pgTable("nextform_business_scraper_targets", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  scanId: text("scan_id").notNull(),
  sourceUrl: text("source_url"),
  sourceProvider: text("source_provider").$type<BusinessSourceProvider>().notNull().default("authorized_url"),
  externalId: text("external_id"),
  latitude: real("latitude"),
  longitude: real("longitude"),
  locationPrecision: text("location_precision"),
  status: text("status").$type<BusinessScanTargetStatus>().notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  errorCode: text("error_code"),
  candidateId: text("candidate_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  foreignKey({
    columns: [table.userId, table.scanId],
    foreignColumns: [businessScraperScans.userId, businessScraperScans.id],
    name: "nextform_business_targets_scan_owner_fk",
  }).onDelete("cascade"),
  index("nextform_business_targets_scan_status_idx").on(table.userId, table.scanId, table.status),
]);

export const businessScraperCandidates = pgTable("nextform_business_scraper_candidates", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  scanId: text("scan_id").notNull(),
  targetId: text("target_id").notNull(),
  businessName: text("business_name").notNull(),
  category: text("category"),
  location: text("location"),
  sourceUrl: text("source_url").notNull(),
  sourceProvider: text("source_provider").$type<BusinessSourceProvider>().notNull().default("authorized_url"),
  externalId: text("external_id"),
  latitude: real("latitude"),
  longitude: real("longitude"),
  locationPrecision: text("location_precision"),
  website: text("website"),
  phone: text("phone"),
  email: text("email"),
  socialUrls: jsonb("social_urls").$type<string[]>().notNull().default([]),
  siteSignals: jsonb("site_signals").$type<BusinessCandidateSiteSignals>().notNull(),
  rating: text("rating"),
  reviewCount: integer("review_count"),
  leadScore: integer("lead_score").notNull(),
  scoreReasons: jsonb("score_reasons").$type<string[]>().notNull().default([]),
  analysis: jsonb("analysis").$type<BusinessCandidateAnalysis | null>(),
  status: text("status").$type<BusinessCandidateStatus>().notNull().default("review"),
  importedLeadId: text("imported_lead_id"),
  collectedAt: timestamp("collected_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  foreignKey({
    columns: [table.userId, table.scanId],
    foreignColumns: [businessScraperScans.userId, businessScraperScans.id],
    name: "nextform_business_candidates_scan_owner_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.userId, table.targetId],
    foreignColumns: [businessScraperTargets.userId, businessScraperTargets.id],
    name: "nextform_business_candidates_target_owner_fk",
  }).onDelete("cascade"),
  index("nextform_business_candidates_scan_created_idx").on(table.userId, table.scanId, table.createdAt),
  uniqueIndex("nextform_business_candidates_external_unique")
    .on(table.userId, table.sourceProvider, table.externalId)
    .where(sql`${table.externalId} IS NOT NULL`),
]);

export const businessScraperAudit = pgTable("nextform_business_scraper_audit", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  scanId: text("scan_id"),
  candidateId: text("candidate_id"),
  action: text("action").notNull(),
  details: jsonb("details").$type<Record<string, string | number | boolean | null>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  index("nextform_business_audit_user_created_idx").on(table.userId, table.createdAt),
]);

export const businessScraperProviderCache = pgTable("nextform_business_scraper_provider_cache", {
  cacheKey: text("cache_key").primaryKey(),
  provider: text("provider").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("nextform_business_provider_cache_expiry_idx").on(table.expiresAt),
]);

export const businessScraperProviderLimits = pgTable("nextform_business_scraper_provider_limits", {
  provider: text("provider").primaryKey(),
  nextAllowedAt: timestamp("next_allowed_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertBusinessScraperScanSchema = createInsertSchema(businessScraperScans);
export type InsertBusinessScraperScan = typeof businessScraperScans.$inferInsert;
export type BusinessScraperScan = typeof businessScraperScans.$inferSelect;
export type BusinessScraperTarget = typeof businessScraperTargets.$inferSelect;
export type BusinessScraperCandidate = typeof businessScraperCandidates.$inferSelect;
