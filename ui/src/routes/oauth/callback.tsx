import OAuthCallback from '@/components/domain/auth/oauth-callback';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/oauth/callback')({
    component: OAuthCallback,
});
