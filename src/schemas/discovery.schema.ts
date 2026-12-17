import { z } from "zod";

export const PlannedQuestionsSchema = z.object({
  done: z.boolean().optional().default(false),
  questions: z.array(
    z.object({
      persona_id: z.string().min(1),
      question: z.string().min(1),
    })
  ),
});
