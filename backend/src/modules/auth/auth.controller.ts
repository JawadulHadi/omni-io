import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Env } from '../../config/env';
import { Public } from '../../common/decorators/auth.decorators';
import { INVITE_TOKEN_PATTERN } from '../workspaces/workspaces.models';
import { LoginDto, RegisterDto, SwitchWorkspaceDto } from './auth.dto';
import { AuthService, GoogleAccountExistsException, REFRESH_TTL_DAYS, Session } from './auth.service';
import { GoogleOAuthService } from './google-oauth.service';

const REFRESH_COOKIE = 'omnisupport_rt';
const STATE_COOKIE = 'omnisupport_oauth';
// Names used before the rename; still read so existing sessions survive the upgrade.
const OLD_REFRESH_COOKIE = 'omniio_rt';
const OLD_STATE_COOKIE = 'omniio_oauth';

const refreshToken = (req: Request): string | undefined => req.cookies?.[REFRESH_COOKIE] ?? req.cookies?.[OLD_REFRESH_COOKIE];

/**
 * REST, not GraphQL, because these endpoints set and read an httpOnly cookie.
 * The refresh token never touches JavaScript: it lives in a SameSite=Strict
 * cookie scoped to /auth, while the short-lived access token stays in memory.
 */
@Public()
@Controller('auth')
@UseGuards(ThrottlerGuard)
@SkipThrottle({ workspace: true })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleOAuthService,
    private readonly cfg: ConfigService<Env, true>,
  ) {}

  @Get('providers')
  @SkipThrottle()
  providers() {
    return { password: true, google: this.google.enabled, signup: this.auth.signupOpen };
  }

  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.register(dto));
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.login(dto.email, dto.password, dto.workspaceId, dto.inviteToken));
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return this.respond(res, await this.auth.refresh(refreshToken(req)));
    } catch (err) {
      this.clearSession(res);
      throw err;
    }
  }

  @Post('switch-workspace')
  @HttpCode(200)
  async switchWorkspace(@Req() req: Request, @Body() dto: SwitchWorkspaceDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.refresh(refreshToken(req), dto.workspaceId));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    await this.auth.logout(req.cookies?.[OLD_REFRESH_COOKIE]);
    this.clearSession(res);
  }

  @Get('google')
  googleStart(@Query('invite') invite: string | undefined, @Res() res: Response) {
    // An invite link survives the round trip to Google inside the state cookie.
    const { url, cookie } = this.google.begin(invite && INVITE_TOKEN_PATTERN.test(invite) ? invite : undefined);
    res.cookie(STATE_COOKIE, cookie, {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax', // must survive the top-level redirect back from Google
      path: '/auth/google',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(url);
  }

  @Get('google/callback')
  async googleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.clearCookie(STATE_COOKIE, { path: '/auth/google' });
    res.clearCookie(OLD_STATE_COOKIE, { path: '/auth/google' });
    const origin = this.cfg.get('CONSOLE_ORIGIN', { infer: true }).split(',')[0];
    try {
      const { profile, inviteToken } = await this.google.complete(code, state, req.cookies?.[STATE_COOKIE] ?? req.cookies?.[OLD_STATE_COOKIE]);
      const session = await this.auth.loginWithGoogle(profile, inviteToken);
      this.respond(res, session);
      res.redirect(`${origin}/?signin=google${session.invitation ? `&invitation=${session.invitation}` : ''}`);
    } catch (err) {
      const reason = err instanceof GoogleAccountExistsException ? 'google_exists' : err instanceof ForbiddenException ? 'signup_closed' : 'google';
      res.redirect(`${origin}/login?error=${reason}`);
    }
  }

  private respond(res: Response, session: Session) {
    res.clearCookie(OLD_REFRESH_COOKIE, { path: '/auth' });
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'strict',
      path: '/auth',
      maxAge: REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      workspaceId: session.workspaceId,
      role: session.role,
      invitation: session.invitation,
    };
  }

  private clearSession(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
    res.clearCookie(OLD_REFRESH_COOKIE, { path: '/auth' });
  }

  private get secure(): boolean {
    return this.cfg.get('COOKIE_SECURE', { infer: true });
  }
}
