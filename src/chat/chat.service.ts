import { Injectable } from '@nestjs/common';
import { DbService } from '../agent/db/db.service';

@Injectable()
export class ChatService {
  constructor(private readonly db: DbService) {}

  async getChatsByUserId(
    userId: number,
  ): Promise<{ role: string; content: unknown; created_at: string }[]> {
    const { rows } = await this.db.query(
      `SELECT [role], content,
              CONVERT(NVARCHAR(MAX),
                SWITCHOFFSET(TODATETIMEOFFSET(created_at, '+00:00'), '-04:00'),
                127) AS created_at
       FROM historial_mensajes
       WHERE chat_id = $1
       ORDER BY created_at ASC`,
      [userId],
    );
    return rows as { role: string; content: unknown; created_at: string }[];
  }

  async deleteByUserIdAndDate(userId: number, fecha: string): Promise<number> {
    const { rows } = await this.db.query(
      `DELETE FROM historial_mensajes
       OUTPUT INSERTED.id
       WHERE chat_id = $1
         AND CAST(SWITCHOFFSET(TODATETIMEOFFSET(created_at, '+00:00'), '-04:00') AS DATE)
             = CAST($2 AS DATE)`,
      [userId, fecha],
    );
    return (rows as { id: number }[]).length;
  }

  async getAllUserIds(): Promise<
    {
      chat_id: number;
      fechas: string[];
      ultima_actividad: string;
      inicio_conversacion: string;
    }[]
  > {
    const { rows } = await this.db.query(
      `SELECT hm.chat_id,
              (SELECT STRING_AGG(d.fecha, ',') WITHIN GROUP (ORDER BY d.fecha ASC)
               FROM (
                 SELECT DISTINCT CAST(SWITCHOFFSET(TODATETIMEOFFSET(hm2.created_at, '+00:00'), '-04:00') AS DATE) AS fecha
                 FROM historial_mensajes hm2
                 WHERE hm2.chat_id = hm.chat_id
               ) d) AS fechas,
              MAX(hm.created_at) AS ultima_actividad,
              MIN(hm.created_at) AS inicio_conversacion
       FROM historial_mensajes hm
       GROUP BY hm.chat_id
       ORDER BY MAX(hm.created_at) DESC`,
    );
    return (
      rows as {
        chat_id: number;
        fechas: string[];
        ultima_actividad: string;
        inicio_conversacion: string;
      }[]
    ).map((r) => ({
      chat_id: r.chat_id,
      fechas: r.fechas,
      ultima_actividad: r.ultima_actividad,
      inicio_conversacion: r.inicio_conversacion,
    }));
  }
  async listPreguntasRespuestas(): Promise<
    {
      id: number;
      pregunta: string;
      respuesta: string;
      updated_at: string;
    }[]
  > {
    const { rows } = await this.db.query(
      'SELECT id, pregunta, respuesta, updated_at FROM conocimiento_especifico ORDER BY id ASC',
    );
    return (
      rows as Array<{
        id: number;
        pregunta: string;
        respuesta: string;
        updated_at: Date;
      }>
    ).map((r) => ({
      id: Number(r.id),
      pregunta: String(r.pregunta),
      respuesta: String(r.respuesta),
      updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : '',
    }));
  }

  async insertPreguntaRespuesta(
    pregunta: string,
    respuesta: string,
  ): Promise<{ success: boolean; id?: number }> {
    const { rows } = await this.db.query(
      `INSERT INTO conocimiento_especifico (pregunta, respuesta)
       OUTPUT INSERTED.id
       VALUES ($1, $2)`,
      [pregunta, respuesta],
    );
    const row = rows[0] as { id?: number } | undefined;
    const id =
      row && typeof row.id !== 'undefined' ? Number(row.id) : undefined;
    return { success: true, id };
  }
  async isChatPaused(chatId: number): Promise<boolean> {
    const { rows } = await this.db.query(
      `SELECT TOP 1 1
       FROM chats_pausados
       WHERE chat_id = $1 AND reanudado_en IS NULL`,
      [chatId],
    );
    return (rows as unknown[]).length > 0;
  }

  async pauseChat(
    chatId: number,
  ): Promise<{ alreadyPaused: boolean; pausado_en: string }> {
    const existing = await this.isChatPaused(chatId);
    if (existing) {
      const { rows } = await this.db.query(
        `SELECT TOP 1 pausado_en
         FROM chats_pausados
         WHERE chat_id = $1 AND reanudado_en IS NULL`,
        [chatId],
      );
      const r = rows[0] as { pausado_en: Date } | undefined;
      return {
        alreadyPaused: true,
        pausado_en: r?.pausado_en ? new Date(r.pausado_en).toISOString() : '',
      };
    }

    await this.db.query(
      `MERGE INTO chats_pausados AS target
       USING (SELECT $1 AS chat_id) AS source
       ON target.chat_id = source.chat_id
       WHEN NOT MATCHED THEN
         INSERT (chat_id) VALUES (source.chat_id)
       WHEN MATCHED AND target.reanudado_en IS NOT NULL THEN
         UPDATE SET pausado_en = SYSUTCDATETIME(), reanudado_en = NULL;`,
      [chatId],
    );
    const { rows } = await this.db.query(
      `SELECT pausado_en FROM chats_pausados WHERE chat_id = $1`,
      [chatId],
    );
    const r = rows[0] as { pausado_en: Date } | undefined;
    return {
      alreadyPaused: false,
      pausado_en: r?.pausado_en ? new Date(r.pausado_en).toISOString() : '',
    };
  }

  async resumeChat(
    chatId: number,
  ): Promise<{ wasPaused: boolean; reanudado_en: string }> {
    const { rows } = await this.db.query(
      `UPDATE chats_pausados
       SET reanudado_en = SYSUTCDATETIME()
       OUTPUT INSERTED.reanudado_en
       WHERE chat_id = $1 AND reanudado_en IS NULL`,
      [chatId],
    );
    const r = rows[0] as { reanudado_en: Date } | undefined;
    if (!r) {
      return { wasPaused: false, reanudado_en: '' };
    }
    return {
      wasPaused: true,
      reanudado_en: new Date(r.reanudado_en).toISOString(),
    };
  }

  async getPauseStatus(chatId: number): Promise<{
    paused: boolean;
    pausado_en?: string;
    reanudado_en?: string;
  }> {
    const { rows } = await this.db.query(
      `SELECT TOP 1 pausado_en, reanudado_en
       FROM chats_pausados
       WHERE chat_id = $1
       ORDER BY pausado_en DESC`,
      [chatId],
    );
    const r = rows[0] as
      | {
          pausado_en: Date;
          reanudado_en: Date | null;
        }
      | undefined;
    if (!r) return { paused: false };
    return {
      paused: r.reanudado_en === null,
      pausado_en: new Date(r.pausado_en).toISOString(),
      reanudado_en: r.reanudado_en
        ? new Date(r.reanudado_en).toISOString()
        : undefined,
    };
  }

  async saveHumanMessage(
    chatId: number,
    message: string,
  ): Promise<{ success: boolean; id?: number; error?: string }> {
    if (!message || !message.trim()) {
      return { success: false, error: 'El mensaje está vacío' };
    }
    try {
      // Wrap en objeto {"text":"..."}: en SQL Server 2025 (compat 170)
      // ISJSON() rechaza escalares JSON; solo acepta objetos/arrays.
      const content = `{"text":${JSON.stringify(message.trim())}}`;
      const { rows } = await this.db.query(
        `INSERT INTO historial_mensajes (chat_id, [role], content)
         OUTPUT INSERTED.id
         VALUES ($1, 'human', $2)`,
        [chatId, content],
      );
      const row = rows[0] as { id?: number } | undefined;
      return { success: true, id: row?.id };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'DB error';
      return { success: false, error: msg };
    }
  }
}
