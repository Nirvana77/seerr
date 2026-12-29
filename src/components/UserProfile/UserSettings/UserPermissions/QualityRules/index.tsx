import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type {
  ProfileRule,
  RequestRulesResponse,
} from '@server/interfaces/api/requestRulesInterfaces';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages(
  'components.UserProfile.UserSettings.UserPermissions.QualityRules',
  {
    title: 'Allowed Quality Profiles',
    description:
      'Which quality profiles this user can pick, for new requests and when changing the quality. The default profile is always allowed.',
    limit: 'Limit the profiles on {server}',
    limitDescription: 'When off, every profile is allowed.',
    default: '{profile} (default)',
    unreachable: 'The profiles could not be loaded.',
    saved: 'Allowed quality profiles saved!',
    failed: 'Something went wrong while saving the quality profiles.',
  }
);

const QualityRules = ({ userId }: { userId: number }) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, mutate } = useSWR<RequestRulesResponse>(
    `/api/v1/user/${userId}/settings/request-rules`,
    { revalidateOnFocus: false }
  );
  const [edited, setEdited] = useState<ProfileRule[] | null>(null);
  const [isSaving, setSaving] = useState(false);

  if (!data) {
    return <LoadingSpinner />;
  }

  const rules = edited ?? data.rules;

  const save = async () => {
    setSaving(true);
    try {
      await axios.put(`/api/v1/user/${userId}/settings/request-rules`, {
        rules,
      });
      await mutate();
      setEdited(null);
      addToast(intl.formatMessage(messages.saved), {
        appearance: 'success',
        autoDismiss: true,
      });
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="section" data-testid="quality-rules">
      <h3 className="heading">{intl.formatMessage(messages.title)}</h3>
      <p className="description">{intl.formatMessage(messages.description)}</p>
      <div className="mt-6 max-w-3xl space-y-6">
        {data.servers.map((server) => {
          const key = `${server.service}-${server.id}`;
          const isThis = (r: ProfileRule) =>
            r.service === server.service && r.serverId === server.id;
          const rule = rules.find(isThis);
          const others = rules.filter((r) => !isThis(r));
          const setProfiles = (profileIds: number[]) =>
            setEdited([
              ...others,
              { service: server.service, serverId: server.id, profileIds },
            ]);

          return (
            <div key={key}>
              <div className="flex items-start">
                <input
                  id={`${key}-limit`}
                  type="checkbox"
                  className="mt-1"
                  checked={!!rule}
                  onChange={() => (rule ? setEdited(others) : setProfiles([]))}
                />
                <label
                  htmlFor={`${key}-limit`}
                  className="ml-3 mt-0 block text-sm leading-6"
                >
                  <span className="font-medium text-white">
                    {intl.formatMessage(messages.limit, {
                      server: server.name,
                    })}
                  </span>
                  <span className="block font-normal text-gray-500">
                    {intl.formatMessage(messages.limitDescription)}
                  </span>
                </label>
              </div>
              {rule && !server.profiles && (
                <p className="ml-10 mt-2 text-sm text-red-400">
                  {intl.formatMessage(messages.unreachable)}
                </p>
              )}
              {rule &&
                server.profiles?.map((profile) => {
                  const isDefault = server.defaultProfileIds.includes(
                    profile.id
                  );
                  const checked =
                    isDefault || rule.profileIds.includes(profile.id);

                  return (
                    <div key={profile.id} className="ml-10 mt-2 flex">
                      <input
                        id={`${key}-${profile.id}`}
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        disabled={isDefault}
                        onChange={() =>
                          setProfiles(
                            checked
                              ? rule.profileIds.filter(
                                  (id) => id !== profile.id
                                )
                              : [...rule.profileIds, profile.id]
                          )
                        }
                      />
                      <label
                        htmlFor={`${key}-${profile.id}`}
                        className="ml-3 mt-0 block text-sm font-medium leading-6 text-white"
                      >
                        {isDefault
                          ? intl.formatMessage(messages.default, {
                              profile: profile.name,
                            })
                          : profile.name}
                      </label>
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
      <div className="actions">
        <div className="flex justify-end">
          <Button
            buttonType="primary"
            onClick={save}
            disabled={isSaving || !edited}
          >
            <ArrowDownOnSquareIcon />
            <span>
              {intl.formatMessage(
                isSaving ? globalMessages.saving : globalMessages.save
              )}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
};

export default QualityRules;
