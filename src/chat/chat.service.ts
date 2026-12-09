import { Injectable } from '@nestjs/common';
import { DbService } from '../agent/db/db.service';

export const DEFAULT_CHAT_TITLE = 'Nueva conversación';

export function deriveChatTitle(message: string): string {
  const clean = (message ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return DEFAULT_CHAT_TITLE;
  if (clean.length <= 80) return clean;
  return `${clean.slice(0, 79).trimEnd()}…`;
}

export interface UserChatSummary {
  chat_id: number;
  usuario_id: number;
  titulo: string;
  created_at: string;
  updated_at: string;
  ultimo_mensaje_ia: unknown;
}

export interface ChatMessageRecord {
  id: number;
  role: string;
  content: unknown;
  created_at: string;
}

export interface UserChatWithMessages {
  chat_id: number;
  usuario_id: number;
  titulo: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessageRecord[];
}

@Injectable()
export class ChatService {
  constructor(private readonly db: DbService) {}

  async ensureChatForUser(
    usuarioId: number | undefined,
    chatId?: number,
    initialMessage?: string,
    customTitle?: string,
  ): Promise<{ chat_id: number; titulo: string }> {
    const derivedTitle = customTitle?.trim()
      ? customTitle.trim().slice(0, 200)
      : deriveChatTitle(initialMessage ?? '');

    if (!this.db.isAvailable()) {
      return {
        chat_id: chatId && chatId > 0 ? chatId : (usuarioId ?? 1),
        titulo: derivedTitle,
      };
    }

    if (chatId && chatId > 0) {
      const { rows } = await this.db.query(
        `SELECT chat_id, usuario_id, titulo
         FROM dbo.chats
         WHERE chat_id = $1`,
        [chatId],
      );
      const existing = rows[0] as
        | { chat_id: number; usuario_id: number; titulo: string }
        | undefined;
      if (
        existing &&
        (!usuarioId || Number(existing.usuario_id) === Number(usuarioId))
      ) {
        let titulo = String(existing.titulo || DEFAULT_CHAT_TITLE);
        if (
          titulo === DEFAULT_CHAT_TITLE &&
          derivedTitle !== DEFAULT_CHAT_TITLE
        ) {
          await this.db.query(
            `UPDATE dbo.chats
             SET titulo = $1, updated_at = SYSDATETIME()
             WHERE chat_id = $2`,
            [derivedTitle, Number(existing.chat_id)],
          );
          titulo = derivedTitle;
        }
        return { chat_id: Number(existing.chat_id), titulo };
      }
    }

    if (!usuarioId || usuarioId <= 0) {
      return {
        chat_id: chatId && chatId > 0 ? chatId : 1,
        titulo: derivedTitle,
      };
    }

    const { rows } = await this.db.query(
      `INSERT INTO dbo.chats (usuario_id, titulo)
       OUTPUT INSERTED.chat_id, INSERTED.titulo
       VALUES ($1, $2)`,
      [usuarioId, derivedTitle],
    );
    const created = rows[0] as
      | { chat_id: number; titulo: string }
      | undefined;
    if (created) {
      return {
        chat_id: Number(created.chat_id),
        titulo: String(created.titulo || derivedTitle),
      };
    }

    return {
      chat_id: chatId && chatId > 0 ? chatId : usuarioId,
      titulo: derivedTitle,
    };
  }

  async getUserChats(usuarioId: number): Promise<UserChatSummary[]> {
    const { rows } = await this.db.query(
      `SELECT
         c.chat_id,
         c.usuario_id,
         c.titulo,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(c.created_at, '+00:00'), '-04:00'),
           127) AS created_at,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(c.updated_at, '+00:00'), '-04:00'),
           127) AS updated_at,
         (
           SELECT TOP 1 hm.content
           FROM historial_mensajes hm
           WHERE hm.chat_id = c.chat_id AND hm.[role] IN ('assistant', 'human')
           ORDER BY hm.created_at DESC, hm.id DESC
         ) AS ultimo_mensaje_ia
       FROM dbo.chats c
       WHERE c.usuario_id = $1
       ORDER BY c.updated_at DESC, c.chat_id DESC`,
      [usuarioId],
    );
    return (rows as UserChatSummary[]).map((r) => ({
      chat_id: Number(r.chat_id),
      usuario_id: Number(r.usuario_id),
      titulo: String(r.titulo || DEFAULT_CHAT_TITLE),
      created_at: String(r.created_at ?? ''),
      updated_at: String(r.updated_at ?? ''),
      ultimo_mensaje_ia: r.ultimo_mensaje_ia ?? null,
    }));
  }

  async getUserChatsWithMessages(
    usuarioId: number,
  ): Promise<UserChatWithMessages[]> {
    const chatsRes = await this.db.query(
      `SELECT
         c.chat_id,
         c.usuario_id,
         c.titulo,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(c.created_at, '+00:00'), '-04:00'),
           127) AS created_at,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(c.updated_at, '+00:00'), '-04:00'),
           127) AS updated_at
       FROM dbo.chats c
       WHERE c.usuario_id = $1
       ORDER BY c.updated_at DESC, c.chat_id DESC`,
      [usuarioId],
    );

    const msgsRes = await this.db.query(
      `SELECT
         hm.id,
         hm.chat_id,
         hm.[role],
         hm.content,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(hm.created_at, '+00:00'), '-04:00'),
           127) AS created_at
       FROM historial_mensajes hm
       INNER JOIN dbo.chats c ON c.chat_id = hm.chat_id
       WHERE c.usuario_id = $1
       ORDER BY hm.created_at ASC, hm.id ASC`,
      [usuarioId],
    );

    const msgsByChat = new Map<number, ChatMessageRecord[]>();
    for (const row of msgsRes.rows as Array<{
      id: number;
      chat_id: number | string;
      role: string;
      content: unknown;
      created_at: string;
    }>) {
      const cid = Number(row.chat_id);
      if (!Number.isFinite(cid)) continue;
      const list = msgsByChat.get(cid) ?? [];
      list.push({
        id: Number(row.id),
        role: String(row.role),
        content: row.content,
        created_at: String(row.created_at ?? ''),
      });
      msgsByChat.set(cid, list);
    }

    return (
      chatsRes.rows as Array<{
        chat_id: number | string;
        usuario_id: number;
        titulo: string;
        created_at: string;
        updated_at: string;
      }>
    ).map((c) => {
      const cid = Number(c.chat_id);
      return {
        chat_id: cid,
        usuario_id: Number(c.usuario_id),
        titulo: String(c.titulo || DEFAULT_CHAT_TITLE),
        created_at: String(c.created_at ?? ''),
        updated_at: String(c.updated_at ?? ''),
        messages: msgsByChat.get(cid) ?? [],
      };
    });
  }

  async getMessagesByChatId(
    chatId: number,
    usuarioId?: number,
  ): Promise<{ id: number; chat_id: number; role: string; content: unknown; created_at: string }[]> {
    const sqlQuery = usuarioId
      ? `SELECT hm.id, hm.chat_id, hm.[role], hm.content,
                CONVERT(NVARCHAR(MAX),
                  SWITCHOFFSET(TODATETIMEOFFSET(hm.created_at, '+00:00'), '-04:00'),
                  127) AS created_at
         FROM historial_mensajes hm
         INNER JOIN dbo.chats c ON c.chat_id = hm.chat_id
         WHERE hm.chat_id = $1 AND c.usuario_id = $2
         ORDER BY hm.created_at ASC, hm.id ASC`
      : `SELECT hm.id, hm.chat_id, hm.[role], hm.content,
                CONVERT(NVARCHAR(MAX),
                  SWITCHOFFSET(TODATETIMEOFFSET(hm.created_at, '+00:00'), '-04:00'),
                  127) AS created_at
         FROM historial_mensajes hm
         WHERE hm.chat_id = $1
         ORDER BY hm.created_at ASC, hm.id ASC`;
    const params = usuarioId ? [chatId, usuarioId] : [chatId];
    const { rows } = await this.db.query(sqlQuery, params);
    return rows as {
      id: number;
      chat_id: number;
      role: string;
      content: unknown;
      created_at: string;
    }[];
  }

  async createChat(
    usuarioId: number,
    titulo?: string,
  ): Promise<{
    chat_id: number;
    usuario_id: number;
    titulo: string;
    created_at: string;
    updated_at: string;
  } | null> {
    const cleanTitle = titulo?.trim()
      ? titulo.trim().slice(0, 200)
      : DEFAULT_CHAT_TITLE;
    const { rows } = await this.db.query(
      `INSERT INTO dbo.chats (usuario_id, titulo)
       OUTPUT
         INSERTED.chat_id,
         INSERTED.usuario_id,
         INSERTED.titulo,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(INSERTED.created_at, '+00:00'), '-04:00'),
           127) AS created_at,
         CONVERT(NVARCHAR(MAX),
           SWITCHOFFSET(TODATETIMEOFFSET(INSERTED.updated_at, '+00:00'), '-04:00'),
           127) AS updated_at
       VALUES ($1, $2)`,
      [usuarioId, cleanTitle],
    );
    const row = rows[0] as
      | {
          chat_id: number;
          usuario_id: number;
          titulo: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      chat_id: Number(row.chat_id),
      usuario_id: Number(row.usuario_id),
      titulo: String(row.titulo),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async updateChatTitle(
    chatId: number,
    titulo: string,
    usuarioId?: number,
  ): Promise<boolean> {
    const cleanTitle = titulo.trim().slice(0, 200);
    if (!cleanTitle) return false;
    const sqlQuery = usuarioId
      ? `UPDATE dbo.chats
         SET titulo = $1, updated_at = SYSDATETIME()
         OUTPUT INSERTED.chat_id
         WHERE chat_id = $2 AND usuario_id = $3`
      : `UPDATE dbo.chats
         SET titulo = $1, updated_at = SYSDATETIME()
         OUTPUT INSERTED.chat_id
         WHERE chat_id = $2`;
    const params = usuarioId ? [cleanTitle, chatId, usuarioId] : [cleanTitle, chatId];
    const { rows } = await this.db.query(sqlQuery, params);
    return rows.length > 0;
  }

  async deleteChat(chatId: number, usuarioId?: number): Promise<boolean> {
    const sqlQuery = usuarioId
      ? `DELETE FROM dbo.chats
         OUTPUT DELETED.chat_id
         WHERE chat_id = $1 AND usuario_id = $2`
      : `DELETE FROM dbo.chats
         OUTPUT DELETED.chat_id
         WHERE chat_id = $1`;
    const params = usuarioId ? [chatId, usuarioId] : [chatId];
    const { rows } = await this.db.query(sqlQuery, params);
    return rows.length > 0;
  }

  async getChatsByUserId(
    userId: number,
  ): Promise<
    { chat_id: number; titulo: string; role: string; content: unknown; created_at: string }[]
  > {
    const { rows } = await this.db.query(
      `SELECT hm.chat_id, c.titulo, hm.[role], hm.content,
              CONVERT(NVARCHAR(MAX),
                SWITCHOFFSET(TODATETIMEOFFSET(hm.created_at, '+00:00'), '-04:00'),
                127) AS created_at
       FROM historial_mensajes hm
       INNER JOIN dbo.chats c ON c.chat_id = hm.chat_id
       WHERE c.usuario_id = $1
       ORDER BY hm.created_at ASC, hm.id ASC`,
      [userId],
    );
    return rows as {
      chat_id: number;
      titulo: string;
      role: string;
      content: unknown;
      created_at: string;
    }[];
  }

  async deleteByUserIdAndDate(userId: number, fecha: string): Promise<number> {
    const { rows } = await this.db.query(
      `DELETE hm
       OUTPUT DELETED.id
       FROM historial_mensajes hm
       INNER JOIN dbo.chats c ON c.chat_id = hm.chat_id
       WHERE c.usuario_id = $1
         AND CAST(SWITCHOFFSET(TODATETIMEOFFSET(hm.created_at, '+00:00'), '-04:00') AS DATE)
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
      `SELECT c.usuario_id AS chat_id,
              (SELECT STRING_AGG(d.fecha, ',') WITHIN GROUP (ORDER BY d.fecha ASC)
               FROM (
                 SELECT DISTINCT CAST(SWITCHOFFSET(TODATETIMEOFFSET(hm2.created_at, '+00:00'), '-04:00') AS DATE) AS fecha
                 FROM historial_mensajes hm2
                 INNER JOIN dbo.chats c2 ON c2.chat_id = hm2.chat_id
                 WHERE c2.usuario_id = c.usuario_id
               ) d) AS fechas,
              MAX(hm.created_at) AS ultima_actividad,
              MIN(hm.created_at) AS inicio_conversacion
       FROM historial_mensajes hm
       INNER JOIN dbo.chats c ON c.chat_id = hm.chat_id
       GROUP BY c.usuario_id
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
