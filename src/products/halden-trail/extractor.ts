import type { LlmService } from "../../services/llm.service.js";
import type { ModelGatewayOverride } from "../../types/harness.types.js";
import { loadPromptJson, renderPromptTemplate } from "../../utils/prompt-loader.js";
import { TicketExtractionSchema } from "./schemas.js";
import type { HaldenPromptsConfig, TicketExtraction } from "./types.js";

const INJURY_REGEX = /\b(burn(?:ed)?|injur(?:y|ed)|hospital|bleed|medical|fire|flared up|shock|hurt myself|safety hazard|toxic)\b/i;
const LEGAL_REGEX = /\b(lawsuit|lawyer|attorney|sue\b|suing|small claims|court|legal action|ftc|bbb complaint)\b/i;
const ORDER_ID_REGEX = /\b(ord[-_]?[a-z0-9-]+|H[OT]-\d+|[A-Z]{2,4}-\d+|#\d{4,}|\d{5,})\b/i;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

function extractWithKeywords(
  ticketText: string,
  fallbackRegexOrder: string | null,
  fallbackRegexEmail: string | null,
  regexInjury: boolean,
  regexLegal: boolean
): TicketExtraction {
  const lower = ticketText.toLowerCase();
  const isDefective =
    /\b(defect|defective|broken|cracked|leaked|faulty|malfunction|stopped working|doesn't work|does not work|zipper broke|seam ripped|ripped|split|tore|frayed|came apart|unstitched|fell off|peeling)\b/i.test(
      lower
    );
  const isWrong = /\b(wrong item|sent the wrong|incorrect item|received the wrong item)\b/i.test(
    lower
  );
  const isDamaged = /\b(arrived damaged|damaged on arrival|arrived cracked|arrived broken|dented|crushed|shattered)\b/i.test(
    lower
  );
  const usedSignals = /\b(worn|used|wore it|opened and used|washed|muddy|scratched from use)\b/i.test(
    lower
  );
  const unusedSignals = /\b(unused|unworn|never worn|never used|tags still on|with tags|brand new|unopened|still sealed)\b/i.test(
    lower
  );

  return {
    order_id_mentioned: fallbackRegexOrder,
    email_mentioned: fallbackRegexEmail,
    item_mentioned: null,
    kit_part_mentioned: null,
    return_reason: isWrong
      ? "wrong_item"
      : isDamaged
        ? "damaged_on_arrival"
        : isDefective
          ? "defective"
          : "changed_mind",
    item_unused: unusedSignals ? true : usedSignals ? false : true,
    incomplete_return: /\b(missing|without the|lost the|incomplete|only have|didn't include)\b/i.test(
      lower
    ),
    declined_replacement: /\b(no replacement|don't want a replacement|do not want a replacement|rather have a refund|prefer a refund|just refund|just a refund)\b/i.test(
      lower
    ),
    requested_outcome: /\bstore[\s-]?credit\b/i.test(lower)
      ? "store_credit"
      : /\bexchange\b/i.test(lower)
        ? "exchange"
        : /\breplacement\b/i.test(lower)
          ? "replacement"
          : /\brefund|money back\b/i.test(lower)
            ? "refund"
            : "unspecified",
    is_gift_recipient: /\b(gift|present)\b/i.test(lower),
    injury_or_safety_incident: regexInjury,
    legal_threat: regexLegal,
  };
}

export async function extractTicketFields(params: {
  llm: LlmService;
  runId: string;
  ticketText: string;
  gatewayOverride?: ModelGatewayOverride | null;
  workdir?: string;
}): Promise<TicketExtraction> {
  const { llm, runId, ticketText, gatewayOverride, workdir } = params;

  const fallbackRegexOrder = ticketText.match(ORDER_ID_REGEX)?.[1]?.replace(/^#/, "") ?? null;
  const fallbackRegexEmail = ticketText.match(EMAIL_REGEX)?.[0] ?? null;
  const regexInjury = INJURY_REGEX.test(ticketText);
  const regexLegal = LEGAL_REGEX.test(ticketText);

  if (!ticketText.trim()) {
    return extractWithKeywords(
      ticketText,
      fallbackRegexOrder,
      fallbackRegexEmail,
      regexInjury,
      regexLegal
    );
  }

  try {
    const prompts = loadPromptJson<HaldenPromptsConfig>(
      "halden-trail.prompts.json",
      workdir
    );
    const userPrompt = renderPromptTemplate(prompts.userPromptTemplate, {
      ticketText,
    });

    const res = await llm.generateJson<TicketExtraction>({
      runId,
      stage: "deliver_extract",
      gatewayOverride,
      schema: TicketExtractionSchema,
      systemPrompt: prompts.systemPrompt,
      userPrompt,
      timeoutMs: 6000,
      maxAttempts: 2,
    });

    const data = res.data;
    return {
      ...data,
      order_id_mentioned: data.order_id_mentioned || fallbackRegexOrder,
      email_mentioned: data.email_mentioned || fallbackRegexEmail,
      injury_or_safety_incident: data.injury_or_safety_incident || regexInjury,
      legal_threat: data.legal_threat || regexLegal,
    };
  } catch {
    return extractWithKeywords(
      ticketText,
      fallbackRegexOrder,
      fallbackRegexEmail,
      regexInjury,
      regexLegal
    );
  }
}
