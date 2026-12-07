// src/agent/agent.service.ts
// Núcleo del agente Claude, desacoplado de cualquier transporte

import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { conversations } from './state';
import { AiConfigService } from './ai-config.service';
import { TOOLS } from './tools';
import { executeTool } from './executor';
import { buildSystem } from './system';
import { DbService } from './db.service';
import { ChatGateway } from '../chat/chat.gateway';
import { MailAlertService } from './mail-alert.service';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly db: DbService,
    private readonly chatGateway: ChatGateway,
    private readonly mailAlert: MailAlertService,
    private readonly aiConfig: AiConfigService,
  ) {}

  /** Carga el historial desde la base de datos si la memoria en vivo está vacía */
  private async loadHistoryIfEmpty(
    chatId: number,
  ): Promise<Anthropic.MessageParam[]> {
    if (!conversations.has(chatId)) {
      try {
        const { rows } = await this.db.query(
          'SELECT role, content FROM historial_mensajes WHERE chat_id = $1 ORDER BY created_at ASC LIMIT 50',
          [chatId],
        );
        const history = rows.map(
          (r: { role: 'user' | 'assistant'; content: unknown }) => {
            let content = r.content;
            if (typeof content === 'string') {
              try {
                content = JSON.parse(content) as unknown;
              } catch {
                /* texto plano legado */
              }
            }
            return { role: r.role, content } as Anthropic.MessageParam;
          },
        );
        conversations.set(chatId, history);
      } catch (e) {
        this.logger.error(`Error loading history for ${chatId}: ${e}`);
        conversations.set(chatId, []);
      }
    }
    return conversations.get(chatId)!;
  }

  /**
   * Elimina pares tool_use/tool_result huérfanos y normaliza todo content a string o array.
   * Anthropic rechaza: content null/undefined/object-no-array, y tool_use sin su tool_result.
   */
  private normalizeMessages(
    msgs: Anthropic.MessageParam[],
  ): Anthropic.MessageParam[] {
    // Paso 1: normalizar content de cada mensaje individualmente
    const fixed = msgs.map((m) => {
      let content: Anthropic.MessageParam['content'] = m.content;

      if (content === null || content === undefined) {
        content = m.role === 'assistant' ? [] : '';
      }

      if (!Array.isArray(content) && typeof content === 'object') {
        content = [
          content as Anthropic.TextBlockParam | Anthropic.ToolUseBlockParam,
        ];
      }

      if (m.role === 'assistant' && typeof content === 'string') {
        content = [{ type: 'text' as const, text: content }];
      }

      return { role: m.role, content } as Anthropic.MessageParam;
    });

    // Paso 2: eliminar pares huérfanos
    const result: Anthropic.MessageParam[] = [];
    for (let i = 0; i < fixed.length; i++) {
      const m = fixed[i];

      if (m.role === 'assistant' && Array.isArray(m.content)) {
        const hasToolUse = m.content.some(
          (b) =>
            typeof b === 'object' &&
            b !== null &&
            'type' in b &&
            b.type === 'tool_use',
        );
        if (hasToolUse) {
          const next = fixed[i + 1];
          const nextHasResult =
            next?.role === 'user' &&
            Array.isArray(next.content) &&
            next.content.some(
              (b) =>
                typeof b === 'object' &&
                b !== null &&
                'type' in b &&
                b.type === 'tool_result',
            );
          if (!nextHasResult) {
            this.logger.warn('Dropped orphaned tool_use assistant message');
            continue;
          }
        }
      }

      if (m.role === 'user' && Array.isArray(m.content)) {
        const hasToolResult = m.content.some(
          (b) =>
            typeof b === 'object' &&
            b !== null &&
            'type' in b &&
            b.type === 'tool_result',
        );
        if (hasToolResult) {
          const prev = result[result.length - 1];
          const prevHasToolUse =
            prev?.role === 'assistant' &&
            Array.isArray(prev.content) &&
            prev.content.some(
              (b) =>
                typeof b === 'object' &&
                b !== null &&
                'type' in b &&
                b.type === 'tool_use',
            );
          if (!prevHasToolUse) {
            this.logger.warn('Dropped orphaned tool_result user message');
            continue;
          }
        }
      }

      result.push(m);
    }

    return result;
  }

  /** Guarda un mensaje en la base de datos */
  private async persistMessage(
    chatId: number,
    role: string,
    content: any,
  ): Promise<void> {
    try {
      await this.db.query(
        'INSERT INTO historial_mensajes (chat_id, role, content) VALUES ($1, $2, $3)',
        [chatId, role, JSON.stringify(content)],
      );
    } catch (e) {
      this.logger.error(`Error persisting message: ${e}`);
    }
  }

  /**
   * Núcleo del agente. Desacoplado del transporte.
   * Devuelve el texto final consolidado.
   */
  private async runAgentCore(
    chatId: number,
    userText: string,
  ): Promise<string> {
    const history = await this.loadHistoryIfEmpty(chatId);
    history.push({ role: 'user', content: userText });
    await this.persistMessage(chatId, 'user', userText);
    if (history.length > 50) history.splice(0, history.length - 50);

    const messages: Anthropic.MessageParam[] = this.normalizeMessages([
      ...history,
    ]);
    const collected: string[] = [];

    const anthropicClient = await this.aiConfig.getClient();
    const anthropicModel = await this.aiConfig.getModel();

    for (let round = 0; round < 10; round++) {
      const systemPrompt = await buildSystem(chatId, this.db);
      const response = await anthropicClient.messages.create({
        model: anthropicModel,
        max_tokens: 4096,
        system: systemPrompt,
        tools: TOOLS,
        messages,
      });

      const textBlocks = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text);

      const toolUses = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );

      if (toolUses.length === 0) {
        const finalText = textBlocks.join('\n').trim();
        if (finalText) {
          const finalContent: Anthropic.TextBlockParam[] = [
            { type: 'text', text: finalText },
          ];
          history.push({ role: 'assistant', content: finalContent });
          await this.persistMessage(chatId, 'assistant', finalContent);
          collected.push(finalText);
        }
        return collected.join('\n');
      }

      messages.push({ role: 'assistant', content: response.content });
      history.push({ role: 'assistant', content: response.content });
      await this.persistMessage(chatId, 'assistant', response.content);

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        this.logger.log(`tool=${tu.name} input=${JSON.stringify(tu.input)}`);
        const resultStr = await executeTool(
          tu.name,
          tu.input as Record<string, unknown>,
          chatId,
          this.db,
        );
        this.logger.log(`result=${resultStr.slice(0, 200)}`);

        // Si la herramienta devuelve formatted_html, capturarlo
        try {
          const parsed = JSON.parse(resultStr) as {
            success?: boolean;
            formatted_html?: string;
          };
          if (parsed.success && parsed.formatted_html) {
            collected.push(parsed.formatted_html);
          }
        } catch {
          /* no es JSON */
        }

        // Strip formatted_html antes de devolver a Claude (ya capturado)
        let resultForClaude = resultStr;
        try {
          const parsed = JSON.parse(resultStr) as Record<string, unknown>;
          if (parsed.formatted_html) {
            delete parsed.formatted_html;
            resultForClaude = JSON.stringify(parsed);
          }
        } catch {
          /* no es JSON */
        }

        toolResults.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: resultForClaude,
        });
      }
      messages.push({ role: 'user', content: toolResults });
      history.push({ role: 'user', content: toolResults });
      await this.persistMessage(chatId, 'user', toolResults);
    }

    return collected.join('\n');
  }

  /** Limpia historial corrupto y reintenta con historial vacío */
  private async retryWithFreshHistory(
    chatId: number,
    userText: string,
  ): Promise<string> {
    this.logger.warn(
      `Historial corrupto para chat ${chatId}. Limpiando y reintentando...`,
    );
    conversations.delete(chatId);
    try {
      await this.db.query('DELETE FROM historial_mensajes WHERE chat_id = $1', [
        chatId,
      ]);
    } catch (e) {
      this.logger.error(`Error cleaning history: ${e}`);
    }

    const freshMessages: Anthropic.MessageParam[] = [
      { role: 'user', content: userText },
    ];
    const anthropicClient = await this.aiConfig.getClient();
    const anthropicModel = await this.aiConfig.getModel();
    const systemPrompt = await buildSystem(chatId, this.db);
    const response = await anthropicClient.messages.create({
      model: anthropicModel,
      max_tokens: 2048,
      system: systemPrompt,
      tools: TOOLS,
      messages: freshMessages,
    });
    const finalText = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    if (finalText) {
      conversations.set(chatId, [
        { role: 'user', content: userText },
        { role: 'assistant', content: [{ type: 'text', text: finalText }] },
      ]);
      await this.persistMessage(chatId, 'user', userText);
      await this.persistMessage(chatId, 'assistant', [
        { type: 'text', text: finalText },
      ]);
    }
    return finalText;
  }

  /**
   * Punto de entrada público: procesa un mensaje y devuelve la respuesta del agente.
   */
  async chat(chatId: number, userText: string): Promise<string> {
    try {
      const { rows } = await this.db.query(
        `SELECT 1 FROM chats_pausados
         WHERE chat_id = $1 AND reanudado_en IS NULL
         LIMIT 1`,
        [chatId],
      );

      if ((rows as unknown[]).length > 0) {
        // Chat en modo humano: guardar el mensaje del usuario silenciosamente
        // y notificar al panel admin por WebSocket. La IA no responde.
        await this.persistMessage(chatId, 'user', userText);

        // Sincronizar historial en memoria para cuando se reanude
        try {
          const history = await this.loadHistoryIfEmpty(chatId);
          history.push({ role: 'user', content: userText });
          if (history.length > 50) history.splice(0, history.length - 50);
        } catch (e) {
          this.logger.warn(`No se pudo sincronizar historial: ${e}`);
        }

        // Notificar al panel admin en tiempo real (best-effort)
        try {
          this.chatGateway.emitUserMessage(chatId, {
            chat_id: chatId,
            role: 'user',
            content: userText,
          });
        } catch (e) {
          this.logger.warn(`No se pudo emitir WebSocket user-message: ${e}`);
        }

        this.logger.log(
          `Chat ${chatId} pausado. Mensaje del usuario guardado.`,
        );
        return '';
      }

      return await this.runAgentCore(chatId, userText);
    } catch (e) {
      const tokenError = MailAlertService.isTokenError(e);
      if (tokenError) {
        this.logger.error(`Claude tokens agotados: ${e}`);
        this.mailAlert
          .notifyTokensExhausted(String(e))
          .catch((err) =>
            this.logger.error(`Fallo disparando alerta por correo: ${err}`),
          );
      }
      const errStr = String(e);
      // Un error de cuota también es 400: reintentar borraría el historial y fallaría igual.
      if (
        !tokenError &&
        (errStr.includes('valid list') || errStr.includes('400'))
      ) {
        try {
          return await this.retryWithFreshHistory(chatId, userText);
        } catch (retryErr) {
          this.logger.error(`Retry failed: ${retryErr}`);
          if (MailAlertService.isTokenError(retryErr)) {
            this.mailAlert
              .notifyTokensExhausted(
                `Retry falló por tokens agotados: ${String(retryErr)}`,
              )
              .catch((err) =>
                this.logger.error(`Fallo disparando alerta por correo: ${err}`),
              );
          }
          throw new Error(
            'Ocurrió un error procesando tu mensaje. Por favor intenta de nuevo.',
          );
        }
      }
      this.logger.error(`Agent error: ${e}`);
      throw e;
    }
  }
}
