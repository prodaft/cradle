import { Badge } from '@/components/custom/badge';
import SectionLoadError from '@/components/feedback/section-load-error';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { isLoadFailure } from '@/lib/api';
import { roleBadgeVariant, USER_ROLE_LABELS } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { $api } from '@services/openapi/client';

import { Fragment } from 'react';

export default function AccountProfile() {
    const userQuery = $api.useQuery('get', '/users/{user_id}/', {
        params: { path: { user_id: 'me' } },
    });
    const membershipsQuery = $api.useQuery('get', '/users/me/teams/');
    const user = userQuery.data;
    const memberships = membershipsQuery.data;

    const userLoadError = userQuery.error ?? userQuery.failureReason;
    const membershipsLoadError =
        membershipsQuery.error ?? membershipsQuery.failureReason;
    if (isLoadFailure(userLoadError, user)) {
        return (
            <SectionLoadError
                title="Couldn't load your account"
                error={userLoadError}
                onRetry={() => void userQuery.refetch()}
                retrying={userQuery.isFetching}
            />
        );
    }

    if (!user) return null;

    const fields = [
        {
            label: 'ID',
            description: 'Unique identifier of your account',
            value: user.id ?? '',
            mono: true,
        },
        {
            label: 'Username',
            description: 'Used to sign in and shown to other users',
            value: user.username,
        },
        {
            label: 'Email',
            description: 'Used for notifications and password resets',
            value: user.email ?? '',
        },
        ...(user.role
            ? [
                  {
                      label: 'Role',
                      description:
                          'Your platform-wide role, assigned by an administrator',
                      value: USER_ROLE_LABELS[user.role],
                      variant: roleBadgeVariant(user.role),
                  },
              ]
            : []),
    ];

    return (
        <section id='profile'>
            <FieldGroup className='gap-4'>
                {fields.map((field, index) => (
                    <Fragment key={field.label}>
                        {index > 0 && <Separator />}
                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    {field.label}
                                </FieldLabel>
                                <FieldDescription>{field.description}</FieldDescription>
                            </FieldContent>
                            <div className='flex w-80 max-w-full shrink-0 self-start md:self-center'>
                                <Badge
                                    variant={field.variant ?? 'outline'}
                                    title={field.value}
                                    className={cn(
                                        'max-w-full',
                                        field.mono && 'font-mono',
                                    )}
                                >
                                    <span className='truncate'>{field.value}</span>
                                </Badge>
                            </div>
                        </Field>
                    </Fragment>
                ))}
                {isLoadFailure(membershipsLoadError, memberships) && (
                    <>
                        <Separator />
                        <SectionLoadError
                            title="Couldn't load your teams"
                            error={membershipsLoadError}
                            onRetry={() => void membershipsQuery.refetch()}
                            retrying={membershipsQuery.isFetching}
                        />
                    </>
                )}
                {memberships && memberships.length > 0 && (
                    <>
                        <Separator />
                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    {memberships.length === 1 ? 'Team' : 'Teams'}
                                </FieldLabel>
                                <FieldDescription>
                                    Teams you belong to and your role in each
                                </FieldDescription>
                            </FieldContent>
                            <div className='flex w-80 max-w-full shrink-0 flex-wrap gap-1.5 self-start md:self-center'>
                                {memberships.map((membership) => (
                                    <Badge key={membership.team.id} variant='outline'>
                                        {membership.team.name}
                                        {membership.role === 'lead' && (
                                            <span className='text-muted-foreground'>
                                                · Lead
                                            </span>
                                        )}
                                    </Badge>
                                ))}
                            </div>
                        </Field>
                    </>
                )}
            </FieldGroup>
        </section>
    );
}
