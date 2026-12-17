/**
 * Saving a relevance score for a piece of coverage, whoever judged it: the
 * Gemini cron (app/api/cron/coverage-enrich) or Claude (lib/mcp/tools/coverage.ts).
 */
import { isNotPressPage } from '@/lib/coverage-metrics'
import { matchesGameBlacklist } from '@/lib/coverage-confidence'
import { getServerSupabase } from '@/lib/supabase'
import { sendDiscordNotification } from '@/lib/discord'
import { inferTerritory } from '@/lib/territory'

/** What coverage_items.coverage_type accepts */
export const STORED_TYPES = [
  'news', 'review', 'preview', 'interview', 'trailer', 'trailer_repost', 'stream',
  'video', 'guide', 'roundup', 'mention', 'feature', 'informational',
]

export const SENTIMENT_VALUES = ['positive', 'negative', 'neutral', 'mixed']

// Apply score result to an item and update the database
export async function applyScoreResult(
  supabase: ReturnType<typeof getServerSupabase>,
  item: Record<string, unknown>,
  parsed: object,
  gameName: string,
  outletName: string,
  outlet: Record<string, unknown> | null
): Promise<{ approved: boolean; status: string }> {
  const given = parsed as Record<string, unknown>
  const score = Math.max(0, Math.min(100, Number(given.relevance_score) || 0))
  // The column only accepts STORED_TYPES. Anything else (the scorer says "round-up"
  // and "article") would make the whole update fail and leave the item unscored.
  const saidType = String(given.suggested_type || '') === 'round-up' ? 'roundup' : String(given.suggested_type || '')
  const suggestedType = STORED_TYPES.includes(saidType) ? saidType : null
  const sentiment = SENTIMENT_VALUES.includes(given.sentiment as string) ? given.sentiment as string : 'neutral'

  // Determine approval
  let approvalStatus: string | undefined
  if (!['auto_approved', 'manually_approved', 'rejected'].includes(String(item.approval_status))) {
    // Recall boost (B29): lowered auto-reject threshold 50 → 30 so borderline
    // items appear as pending_review for Stephanie to triage instead of being
    // silently dropped. Auto-approve threshold stays at 80 to avoid false
    // positives in the curated feed.
    if (score >= 80) approvalStatus = 'auto_approved'
    else if (score < 30) approvalStatus = 'rejected'
    else approvalStatus = 'pending_review'
    // A blacklist word set for this game wins over the score: a different game
    // with a near identical name scores very high
    if (approvalStatus !== 'rejected') {
      const meta = (item.source_metadata || {}) as Record<string, unknown>
      const text = [item.title, item.url, meta.description_snippet, meta.description].filter(Boolean).join(' ')
      if (await matchesGameBlacklist(supabase, item.game_id as string | null, text)) approvalStatus = 'rejected'
    }
  }

  const isAiGenerated = given.is_ai_generated === true

  // Territory: prefer scanner-set value, then AI suggestion, then infer from outlet domain
  let territory = item.territory as string | null
  if (!territory && given.territory && typeof given.territory === 'string') {
    territory = given.territory as string
  }
  if (!territory) {
    const outletDomain = String(outlet?.domain || '')
    territory = inferTerritory(outletDomain)
  }

  const updates: Record<string, unknown> = {
    relevance_score: score,
    relevance_reasoning: String(given.relevance_reasoning || ''),
    sentiment,
    is_ai_generated: isAiGenerated,
    updated_at: new Date().toISOString(),
  }

  // Propagate outlet traffic to item if missing
  if (!item.monthly_unique_visitors && outlet?.monthly_unique_visitors) {
    updates.monthly_unique_visitors = outlet.monthly_unique_visitors
  }

  // Only update territory if we have a value and the item doesn't already have one
  if (territory && !item.territory) {
    updates.territory = territory
  }

  // Always update coverage_type with AI suggestion unless manually set
  if (suggestedType && (!item.coverage_type || item.coverage_type === 'news')) {
    updates.coverage_type = suggestedType
  }

  if (approvalStatus) {
    updates.approval_status = approvalStatus
    if (approvalStatus === 'auto_approved') {
      updates.approved_at = new Date().toISOString()
    }
  }

  const { error: saveError } = await supabase.from('coverage_items').update(updates).eq('id', item.id)
  if (saveError) throw new Error(`Could not save the score: ${saveError.message}`)

  // Send Discord notification for newly auto-approved items
  if (approvalStatus === 'auto_approved') {
    try {
      await sendDiscordNotification({
        id: item.id as string,
        title: (item.title as string) || '',
        url: (item.url as string) || '',
        territory: (item.territory as string) || '',
        coverage_type: (updates.coverage_type as string) || (item.coverage_type as string) || 'article',
        review_score: item.review_score as number | null,
        monthly_unique_visitors: isNotPressPage(item.url) ? 0 : Number(outlet?.monthly_unique_visitors || 0),
        outlet_name: outletName,
        outlet_tier: String(outlet?.tier || 'untiered'),
        game_name: gameName,
        client_id: item.client_id as string,
        game_id: item.game_id as string,
      })
    } catch (discordErr) {
      console.error(`Discord notification error for item ${item.id}:`, discordErr)
    }
  }

  return { approved: approvalStatus === 'auto_approved', status: approvalStatus || String(item.approval_status) }
}

