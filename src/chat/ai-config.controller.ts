import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Put,
} from '@nestjs/common';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { AiConfigService } from '../agent/ai-config.service';

class UpdateAiConfigDto {
  @IsOptional()
  @IsString()
  anthropicApiKey?: string;

  @IsOptional()
  @IsString()
  anthropicModel?: string;

  @IsOptional()
  @IsBoolean()
  clearApiKey?: boolean;
}

class TestAiConfigDto {
  @IsOptional()
  @IsString()
  anthropicApiKey?: string;
}

@Controller('config/ai')
export class AiConfigController {
  constructor(private readonly aiConfigService: AiConfigService) {}

  @Get('')
  async getConfig() {
    try {
      const config = await this.aiConfigService.getPublicConfig(true);
      return { success: true, config };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Put('')
  @HttpCode(200)
  async updateConfig(@Body() body: UpdateAiConfigDto) {
    try {
      const config = await this.aiConfigService.updateConfig({
        anthropicApiKey: body.anthropicApiKey,
        anthropicModel: body.anthropicModel,
        clearApiKey: body.clearApiKey,
      });
      return {
        success: true,
        message: 'Configuración de Anthropic guardada correctamente.',
        config,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('test')
  @HttpCode(200)
  async testConnection(@Body() body: TestAiConfigDto) {
    try {
      const result = await this.aiConfigService.testConnection(
        body?.anthropicApiKey,
      );
      return {
        success: result.valid,
        valid: result.valid,
        models: result.models,
        error: result.error,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal server error';
      throw new HttpException(
        { success: false, valid: false, error: message },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
