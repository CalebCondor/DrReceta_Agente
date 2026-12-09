import {
  Body,
  Controller,
  HttpCode,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Query,
  ParseIntPipe,
  HttpException,
  HttpStatus,
  Logger,
  Headers,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsNumber, IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { AgentService } from '../agent/agent.service';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import {
  extraerToken,
  leerClaimsDelToken,
  resolverAlcance,
} from '../agent/scope/hospital-scope';
import { sessions } from '../agent/state/session';
class PreguntaRespuestaDto {
  @IsString()
  @IsNotEmpty()
  pregunta!: string;

  @IsString()
  @IsNotEmpty()
  respuesta!: string;
}
// src/chat/chat.controller.ts

class ChatDto {
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  chat_id?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  usuario_id?: number;

  @IsOptional()
  @IsString()
  titulo?: string;

  @IsString()
  @IsNotEmpty()
  message!: string;

  @IsOptional()
  @IsString()
  user_name?: string;

  /**
   * Token JWT de Audita (opcional).
   *
   * El frontend lo envía en cada mensaje para que el agente pueda:
   *   · resolver el alcance hospitalario del usuario
   *     (`GET /api/hospitales/activos` con `Authorization: Bearer`), y
   *   · reenviarlo a los endpoints de `/api/*` de Audita.
   *
   * El token NUNCA se loguea ni se devuelve en la respuesta.
   */
  @IsOptional()
  @IsString()
  token?: string;
}

@Controller('chat')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly agentService: AgentService,
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  private requireAuthenticatedUserId(authorization?: string): number {
    const token = extraerToken(authorization);
    const claims = leerClaimsDelToken(token ?? undefined);
    if (!claims.sub || claims.sub <= 0) {
      throw new HttpException(
        { success: false, error: 'No autenticado.' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    return claims.sub;
  }
  // Listar todas las preguntas y respuestas
  @Get('/conocimiento')
  async listPreguntasRespuestas() {
    try {
      const data = await this.chatService.listPreguntasRespuestas();
      return { success: true, total: data.length, data };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server errors';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Insertar una nueva pregunta y respuesta
  @Post('/conocimiento')
  @HttpCode(201)
  async insertPreguntaRespuesta(@Body() body: PreguntaRespuestaDto) {
    try {
      const result = await this.chatService.insertPreguntaRespuesta(
        body.pregunta,
        body.respuesta,
      );
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('')
  @HttpCode(200)
  async chat(
    @Body() body: ChatDto,
    @Headers('authorization') authorization?: string,
  ) {
    const incomingAt = Date.now();
    const token = extraerToken(authorization, body.token);
    const tokenClaims = leerClaimsDelToken(token ?? undefined);
    const usuarioId = tokenClaims.sub ?? body.usuario_id;

    let resolvedChatId = body.chat_id ?? usuarioId ?? 1;
    let resolvedTitulo = body.titulo ?? 'Nueva conversación';

    try {
      const ensured = await this.chatService.ensureChatForUser(
        usuarioId,
        body.chat_id,
        body.message,
        body.titulo,
      );
      resolvedChatId = ensured.chat_id;
      resolvedTitulo = ensured.titulo;

      this.logger.log(
        `[chat] RECIBIDO  chat_id=${resolvedChatId} usuario_id=${usuarioId ?? '-'} user=${body.user_name ?? '-'} ` +
          `len=${body.message.length} preview="${body.message.slice(0, 80).replace(/\n/g, ' ')}"`,
      );

      if (token) {
        // Se actualiza la sesión SIN perder lo que ya había (filtros
        // activos, alcance hospitalario, nombre).
        const sesion = sessions.get(resolvedChatId) ?? {};
        sesion.token = token;
        if (usuarioId) sesion.user_id = usuarioId;
        if (body.user_name) sesion.name = body.user_name;
        sessions.set(resolvedChatId, sesion);

        // Se resuelve el alcance hospitalario ANTES de generar la
        // respuesta: así el system prompt ya sabe a qué hospitales tiene
        // acceso el usuario desde el primer turno.
        await resolverAlcance(resolvedChatId, token);
      } else {
        this.logger.warn(
          `[chat] chat_id=${resolvedChatId} llega SIN token: el agente no podrá ` +
            `aplicar el alcance hospitalario del usuario.`,
        );
      }

      const response = await this.agentService.chat(
        resolvedChatId,
        body.message,
      );
      const elapsedMs = Date.now() - incomingAt;
      const ok = typeof response === 'string' && response.length > 0;
      this.logger.log(
        `[chat] RESPONDIDO chat_id=${resolvedChatId} ok=${ok} ${elapsedMs}ms ` +
          `resp_len=${response?.length ?? 0} preview="${(response ?? '').slice(0, 80).replace(/\n/g, ' ')}"`,
      );
      return {
        success: true,
        chat_id: resolvedChatId,
        titulo: resolvedTitulo,
        response,
      };
    } catch (e) {
      const elapsedMs = Date.now() - incomingAt;
      const message = e instanceof Error ? e.message : 'Internal server error';
      this.logger.error(
        `[chat] ERROR      chat_id=${resolvedChatId} ${elapsedMs}ms - ${message}`,
      );
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/history')
  async getAuthenticatedHistory(
    @Headers('authorization') authorization?: string,
  ) {
    try {
      const usuarioId = this.requireAuthenticatedUserId(authorization);
      const chats = await this.chatService.getUserChatsWithMessages(usuarioId);
      return {
        success: true,
        usuario_id: usuarioId,
        total: chats.length,
        chats,
      };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('/history')
  @HttpCode(201)
  async createAuthenticatedChat(
    @Headers('authorization') authorization?: string,
    @Body() body?: { titulo?: string },
  ) {
    try {
      const usuarioId = this.requireAuthenticatedUserId(authorization);
      const chat = await this.chatService.createChat(usuarioId, body?.titulo);
      if (!chat) {
        throw new HttpException(
          { success: false, error: 'No se pudo crear el chat.' },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      return { success: true, chat: { ...chat, messages: [] } };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch('/history')
  async updateAuthenticatedChatTitle(
    @Headers('authorization') authorization?: string,
    @Body() body?: { chat_id?: number; titulo?: string },
  ) {
    try {
      const usuarioId = this.requireAuthenticatedUserId(authorization);
      const chatId = Number(body?.chat_id);
      const titulo =
        typeof body?.titulo === 'string'
          ? body.titulo.trim().slice(0, 200)
          : '';
      if (!Number.isFinite(chatId) || chatId <= 0 || !titulo) {
        throw new HttpException(
          { success: false, error: 'Se requieren chat_id válido y titulo.' },
          HttpStatus.BAD_REQUEST,
        );
      }
      const updated = await this.chatService.updateChatTitle(
        chatId,
        titulo,
        usuarioId,
      );
      return { success: updated, chat_id: chatId, titulo };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete('/history')
  async deleteAuthenticatedHistory(
    @Headers('authorization') authorization?: string,
    @Query('chat_id') chatIdParam?: string,
    @Query('fecha') fechaParam?: string,
  ) {
    try {
      const usuarioId = this.requireAuthenticatedUserId(authorization);

      const trimmedChatId = chatIdParam?.trim();
      if (trimmedChatId) {
        const chatId = Number(trimmedChatId);
        if (!Number.isFinite(chatId) || chatId <= 0) {
          throw new HttpException(
            { success: false, error: 'Parámetro chat_id inválido.' },
            HttpStatus.BAD_REQUEST,
          );
        }
        const deleted = await this.chatService.deleteChat(chatId, usuarioId);
        return { success: true, deleted: deleted ? 1 : 0 };
      }

      const fecha = fechaParam?.trim() ?? '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        const deleted = await this.chatService.deleteByUserIdAndDate(
          usuarioId,
          fecha,
        );
        return { success: true, deleted };
      }

      throw new HttpException(
        {
          success: false,
          error: 'Se requiere chat_id válido o fecha (YYYY-MM-DD).',
        },
        HttpStatus.BAD_REQUEST,
      );
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/user/:us_id/chats')
  async getUserChats(@Param('us_id', ParseIntPipe) usId: number) {
    try {
      const chats = await this.chatService.getUserChats(usId);
      return { success: true, usuario_id: usId, total: chats.length, chats };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('/user/:us_id/chats')
  @HttpCode(201)
  async createUserChat(
    @Param('us_id', ParseIntPipe) usId: number,
    @Body() body: { titulo?: string },
  ) {
    try {
      const chat = await this.chatService.createChat(usId, body?.titulo);
      return { success: true, chat };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/:chat_id/messages')
  async getMessagesByChat(@Param('chat_id', ParseIntPipe) chatId: number) {
    try {
      const messages = await this.chatService.getMessagesByChatId(chatId);
      return {
        success: true,
        chat_id: chatId,
        total: messages.length,
        messages,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch('/:chat_id/title')
  async updateChatTitle(
    @Param('chat_id', ParseIntPipe) chatId: number,
    @Body() body: { titulo?: string },
  ) {
    try {
      const titulo = (body?.titulo ?? '').trim();
      if (!titulo) {
        throw new HttpException(
          { success: false, error: 'El título es requerido.' },
          HttpStatus.BAD_REQUEST,
        );
      }
      const updated = await this.chatService.updateChatTitle(chatId, titulo);
      return { success: updated, chat_id: chatId, titulo };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete('/:chat_id')
  async deleteChat(@Param('chat_id', ParseIntPipe) chatId: number) {
    try {
      const deleted = await this.chatService.deleteChat(chatId);
      return { success: deleted, chat_id: chatId };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/user/:us_id')
  async getChatsByUser(@Param('us_id', ParseIntPipe) usId: number) {
    try {
      const messages = await this.chatService.getChatsByUserId(usId);
      return { success: true, chat_id: usId, total: messages.length, messages };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete('/user/:us_id/fecha/:fecha')
  async deleteByUserIdAndDate(
    @Param('us_id', ParseIntPipe) usId: number,
    @Param('fecha') fecha: string,
  ) {
    try {
      const deleted = await this.chatService.deleteByUserIdAndDate(usId, fecha);
      return {
        success: true,
        message: `Se eliminaron ${deleted} mensaje(s) del chat ${usId} en la fecha ${fecha}.`,
        deleted,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/users')
  async getAllUserIds() {
    try {
      const user_ids = await this.chatService.getAllUserIds();
      return { success: true, total: user_ids.length, user_ids };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Pausar la conversación con un usuario (la IA deja de responderle)
  @Post('/user/:us_id/pause')
  @HttpCode(200)
  async pauseChat(@Param('us_id', ParseIntPipe) usId: number) {
    try {
      const result = await this.chatService.pauseChat(usId);
      this.chatGateway.emitPauseStatus(usId, true);
      return {
        success: true,
        chat_id: usId,
        alreadyPaused: result.alreadyPaused,
        pausado_en: result.pausado_en,
        message: result.alreadyPaused
          ? `El chat ${usId} ya estaba pausado.`
          : `Chat ${usId} pausado. La IA dejará de responder hasta que se reanude.`,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Reanudar la conversación con un usuario (la IA vuelve a responderle)
  @Post('/user/:us_id/resume')
  @HttpCode(200)
  async resumeChat(@Param('us_id', ParseIntPipe) usId: number) {
    try {
      const result = await this.chatService.resumeChat(usId);
      this.chatGateway.emitPauseStatus(usId, false);
      return {
        success: true,
        chat_id: usId,
        wasPaused: result.wasPaused,
        reanudado_en: result.reanudado_en,
        message: result.wasPaused
          ? `Chat ${usId} reanudado. La IA volverá a responder.`
          : `El chat ${usId} no estaba pausado.`,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Consultar el estado de pausa de un chat
  @Get('/user/:us_id/pause-status')
  async getPauseStatus(@Param('us_id', ParseIntPipe) usId: number) {
    try {
      const status = await this.chatService.getPauseStatus(usId);
      return { success: true, chat_id: usId, ...status };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // Guardar un mensaje escrito por un humano (mientras la IA está pausada)
  @Post('/user/:us_id/human-message')
  @HttpCode(201)
  async saveHumanMessage(
    @Param('us_id', ParseIntPipe) usId: number,
    @Body() body: { message?: string },
  ) {
    try {
      const message = (body?.message ?? '').toString();
      const result = (await this.chatService.saveHumanMessage(
        usId,
        message,
      )) as {
        success: boolean;
        error?: string;
        id?: number | string;
      };
      if (!result.success) {
        return { success: false, error: result.error };
      }
      // Emitir por WebSocket a todos los clientes suscritos a este chat
      this.chatGateway.emitHumanMessage(usId, {
        id: result.id,
        chat_id: usId,
        role: 'human',
        content: message.trim(),
      });
      return { success: true, chat_id: usId, id: result.id };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
