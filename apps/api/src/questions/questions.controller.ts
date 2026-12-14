import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import {
  AnswerQuestionDto,
  answerQuestionSchema,
  CreateQuestionDto,
  createQuestionSchema,
  listQuestionsQuery,
  QuestionDto,
  UpdateQuestionDto,
  updateQuestionSchema,
} from './dto.js';
import { QuestionsService } from './questions.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('questions')
@ApiBearerAuth()
@Controller('projects/:projectId/questions')
export class QuestionsController {
  constructor(private readonly questions: QuestionsService) {}

  @Get()
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Câu hỏi làm rõ yêu cầu của dự án' })
  @ApiQuery({ name: 'status', required: false, enum: ['open', 'sent', 'answered'] })
  @ApiQuery({ name: 'blocking', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({ type: QuestionDto, isArray: true })
  @ApiNotFoundResponse()
  list(
    @Param('projectId', uuid()) projectId: string,
    @Query() query: unknown,
  ): Promise<QuestionDto[]> {
    const q = parseBody(listQuestionsQuery, query);
    return this.questions.list(projectId, {
      ...(q.status ? { status: q.status } : {}),
      ...(q.blocking ? { blocking: q.blocking === 'true' } : {}),
    });
  }

  @Post()
  @Roles('pm', 'runner')
  @ApiOperation({ summary: 'Tạo câu hỏi (PM hoặc Analyst agent qua runner)' })
  @ApiBody({ type: CreateQuestionDto })
  @ApiCreatedResponse({ type: QuestionDto })
  create(
    @Param('projectId', uuid()) projectId: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<QuestionDto> {
    return this.questions.create(projectId, parseBody(createQuestionSchema, body), p);
  }

  @Patch(':qid')
  @ApiOperation({ summary: 'Sửa nội dung / cờ blocking (khi chưa trả lời)' })
  @ApiBody({ type: UpdateQuestionDto })
  @ApiOkResponse({ type: QuestionDto })
  @ApiConflictResponse({ description: 'Đã trả lời' })
  update(
    @Param('projectId', uuid()) projectId: string,
    @Param('qid', uuid()) qid: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<QuestionDto> {
    return this.questions.update(projectId, qid, parseBody(updateQuestionSchema, body), p);
  }

  @Post(':qid/send')
  @HttpCode(200)
  @ApiOperation({ summary: 'Đánh dấu đã gửi khách (open → sent)' })
  @ApiOkResponse({ type: QuestionDto })
  @ApiConflictResponse({ description: 'Không ở trạng thái open' })
  send(
    @Param('projectId', uuid()) projectId: string,
    @Param('qid', uuid()) qid: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<QuestionDto> {
    return this.questions.send(projectId, qid, p);
  }

  @Post(':qid/answer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Nhập câu trả lời của khách (trả lời lại = cập nhật)' })
  @ApiBody({ type: AnswerQuestionDto })
  @ApiOkResponse({ type: QuestionDto })
  answer(
    @Param('projectId', uuid()) projectId: string,
    @Param('qid', uuid()) qid: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<QuestionDto> {
    return this.questions.answer(projectId, qid, parseBody(answerQuestionSchema, body).answer, p);
  }
}
