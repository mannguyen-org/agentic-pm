import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import { FeedbackDto, InboxDto, inboxQuery, ReviewDto } from './dto.js';
import { ReviewsService } from './reviews.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('reviews')
@ApiBearerAuth()
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('reviews')
  @ApiOperation({ summary: 'Review Inbox: task awaiting_review và gate chờ duyệt (PM)' })
  @ApiQuery({ name: 'status', required: false, enum: ['pending'] })
  @ApiOkResponse({ type: InboxDto })
  inbox(@Query() query: unknown): Promise<InboxDto> {
    parseBody(inboxQuery, query);
    return this.reviews.inbox();
  }

  @Get('tasks/:id/reviews')
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Lịch sử review của task, mới nhất trước' })
  @ApiOkResponse({ type: ReviewDto, isArray: true })
  @ApiNotFoundResponse()
  history(@Param('id', uuid()) id: string): Promise<ReviewDto[]> {
    return this.reviews.history(id);
  }

  @Get('tasks/:id/feedback')
  @Roles('pm', 'scheduler', 'runner')
  @ApiOperation({ summary: 'Feedback của PM đóng gói markdown cho lần chạy lại (runner)' })
  @ApiOkResponse({ type: FeedbackDto })
  @ApiNotFoundResponse()
  feedback(@Param('id', uuid()) id: string): Promise<FeedbackDto> {
    return this.reviews.feedback(id);
  }
}
