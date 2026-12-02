// src/agent/agent.service.ts
// Núcleo del agente Carlos (Custodia) usando Anthropic SDK sobre MiniMax.

import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { client, ANTHROPIC_MODEL } from './llm/client';
import { conversations, sessions } from './state/session';
import { TOOLS } from './tools/tools';
import { executeTool } from './tools/executor';
import { buildCustodiaSystemPrompt } from './prompt/system';
import { DbService } from './db/db.service';

const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_MESSAGES = 24;

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(private readonly db: DbService) {}

  async chat(chatId: number, userMessage: string): Promise<string> {
    const trimmed = userMessage.trim();
    if (!trimmed) {
      return '¿En qué te puedo ayudar con las credenciales y documentos de Custodia?';
    }

    const history = conversations.get(chatId) ?? [];
    history.push({ role: 'user', content: trimmed });

    // Mantener ventana acotada para no saturar contexto
    while (history.length > MAX_HISTORY_MESSAGES) {
      history.shift();
    }
    conversations.set(chatId, history);

    const session = sessions.get(chatId);
    const systemPrompt = buildCustodiaSystemPrompt(session?.name);

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      this.logger.log(
        `[agent] chat_id=${chatId} round=${round + 1} model=${ANTHROPIC_MODEL}`,
      );

      const response = await client.messages.create({
        model: ANTHROPIC_MODEL,
        max_tokens: 2048,
        system: systemPrompt,
        tools: TOOLS,
        messages: history,
      });

      const assistantBlocks = response.content ?? [];

      // Guardar la respuesta del asistente (incluyendo tool_use si los hay)
      history.push({
        role: 'assistant',
        content: assistantBlocks,
      });

      const toolUses = assistantBlocks.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );

      if (toolUses.length === 0) {
        const visibleText = assistantBlocks
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();

        return (
          visibleText ||
          'No pude generar una respuesta en este momento. ¿Puedes intentarlo de nuevo?'
        );
      }

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        const input =
          toolUse.input && typeof toolUse.input === 'object'
            ? (toolUse.input as Record<string, unknown>)
            : {};

        this.logger.log(
          `[agent] chat_id=${chatId} tool=${toolUse.name} input=${JSON.stringify(input)}`,
        );

        const resultStr = await executeTool(
          toolUse.name,
          input,
          chatId,
          this.db,
        );

        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: resultStr,
        });
      }

      history.push({
        role: 'user',
        content: toolResults,
      });
    }

    return 'Alcancé el límite de consultas para responder esa pregunta. ¿Puedes ser un poco más específico?';
  }
}
