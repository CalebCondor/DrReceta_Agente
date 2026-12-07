// src/chat/chat.module.ts

import { Module } from '@nestjs/common';
import { DbService } from '../agent/db.service';
import { AgentService } from '../agent/agent.service';
import { AiConfigService } from '../agent/ai-config.service';
import { AutoResumeService } from '../agent/auto-resume.service';
import { MailAlertService } from '../agent/mail-alert.service';
import { ChatController } from './chat.controller';
import { AiConfigController } from './ai-config.controller';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';

@Module({
  controllers: [ChatController, AiConfigController],
  providers: [
    DbService,
    AiConfigService,
    AgentService,
    ChatService,
    ChatGateway,
    AutoResumeService,
    MailAlertService,
  ],
  exports: [ChatGateway, AiConfigService],
})
export class ChatModule {}
