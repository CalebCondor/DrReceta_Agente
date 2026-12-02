import {
  Body,
  Controller,
  HttpCode,
  Post,
  Get,
  Delete,
  Param,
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
import { extraerToken, resolverAlcance } from '../agent/scope/hospital-scope';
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
  @IsNumber()
  @Type(() => Number)
  chat_id!: number;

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
    this.logger.log(
      `[chat] RECIBIDO  chat_id=${body.chat_id} user=${body.user_name ?? '-'} ` +
        `len=${body.message.length} preview="${body.message.slice(0, 80).replace(/\n/g, ' ')}"`,
    );
    try {
      // ─── Token de Audita ──────────────────────────────────────────────
      // Llega por el header `Authorization: Bearer` o por el campo `token`
      // del body (el frontend usa el body porque el rewrite de Next.js no
      // garantiza reenviar el header). Se guarda en la sesión en memoria
      // para poder reenviarlo a los endpoints de `/api/*` de Audita.
      //
      // El token NO se loguea en ningún punto.
      const token = extraerToken(authorization, body.token);

      if (token) {
        // Se actualiza la sesión SIN perder lo que ya había (filtros
        // activos, alcance hospitalario, nombre).
        const sesion = sessions.get(body.chat_id) ?? {};
        sesion.token = token;
        if (body.user_name) sesion.name = body.user_name;
        sessions.set(body.chat_id, sesion);

        // Se resuelve el alcance hospitalario ANTES de generar la
        // respuesta: así el system prompt ya sabe a qué hospitales tiene
        // acceso el usuario desde el primer turno.
        await resolverAlcance(body.chat_id, token);
      } else {
        this.logger.warn(
          `[chat] chat_id=${body.chat_id} llega SIN token: el agente no podrá ` +
            `aplicar el alcance hospitalario del usuario.`,
        );
      }

      const response = await this.agentService.chat(body.chat_id, body.message);
      const elapsedMs = Date.now() - incomingAt;
      const ok = typeof response === 'string' && response.length > 0;
      this.logger.log(
        `[chat] RESPONDIDO chat_id=${body.chat_id} ok=${ok} ${elapsedMs}ms ` +
          `resp_len=${response?.length ?? 0} preview="${(response ?? '').slice(0, 80).replace(/\n/g, ' ')}"`,
      );
      return { success: true, response };
    } catch (e) {
      const elapsedMs = Date.now() - incomingAt;
      const message = e instanceof Error ? e.message : 'Internal server error';
      this.logger.error(
        `[chat] ERROR      chat_id=${body.chat_id} ${elapsedMs}ms - ${message}`,
      );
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
