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

const messages = defineMessages('components.QualityRules', {
  title: 'Allowed Quality Profiles',
  titleDefault: 'Default Allowed Quality Profiles',
  description:
    'Which quality profiles this user can pick, for new requests and when changing the quality. The default profile of the server is always allowed.',
  descriptionDefault:
    'Which quality profiles users can pick, for new requests and when changing the quality. Applies to every user, also existing ones, unless their own permissions page says otherwise. The default profile of the server is always allowed.',
  inherit: 'Use the default for all users',
  all: 'All profiles',
  selected: 'Only selected profiles',
  currentDefault: 'Currently: {profiles}',
  default: '{profile} (default)',
  unreachable: 'The profiles could not be loaded.',
  saved: 'Allowed quality profiles saved!',
  failed: 'Something went wrong while saving the quality profiles.',
});

type Server = RequestRulesResponse['servers'][number];

interface QualityRulesProps {
  /** Leave out to edit the default for all users */
  userId?: number;
}

const QualityRules = ({ userId }: QualityRulesProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const url = userId
    ? `/api/v1/user/${userId}/settings/request-rules`
    : '/api/v1/settings/request-rules';
  const { data, mutate } = useSWR<RequestRulesResponse>(url, {
    revalidateOnFocus: false,
  });
  const [edited, setEdited] = useState<ProfileRule[] | null>(null);
  const [isSaving, setSaving] = useState(false);

  if (!data) {
    return <LoadingSpinner />;
  }

  const rules = edited ?? data.rules;

  const save = async () => {
    setSaving(true);
    try {
      await axios.put(url, { rules });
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

  const describe = (server: Server, rule?: ProfileRule) =>
    !rule?.profileIds
      ? intl.formatMessage(messages.all)
      : (server.profiles ?? [])
          .filter(
            ({ id }) =>
              server.defaultProfileIds.includes(id) ||
              rule.profileIds?.includes(id)
          )
          .map(({ name }) => name)
          .join(', ');

  return (
    <div className="section" data-testid="quality-rules">
      <h3 className="heading">
        {intl.formatMessage(userId ? messages.title : messages.titleDefault)}
      </h3>
      <p className="description">
        {intl.formatMessage(
          userId ? messages.description : messages.descriptionDefault
        )}
      </p>
      <div className="mt-6 max-w-3xl space-y-6">
        {data.servers.map((server) => {
          const key = `${server.service}-${server.id}`;
          const isThis = (r: ProfileRule) =>
            r.service === server.service && r.serverId === server.id;
          const rule = rules.find(isThis);
          const others = rules.filter((r) => !isThis(r));
          const defaultRule = data.defaults?.find(isThis);
          const setProfiles = (profileIds: number[] | null) =>
            setEdited([
              ...others,
              { service: server.service, serverId: server.id, profileIds },
            ]);
          const selected = rule?.profileIds;
          const mode = selected
            ? 'selected'
            : userId && !rule
              ? 'inherit'
              : 'all';

          return (
            <div key={key}>
              <label
                htmlFor={`${key}-mode`}
                className="block font-medium text-white"
              >
                {server.name}
              </label>
              <select
                id={`${key}-mode`}
                className="mt-1 border-gray-700 bg-gray-800"
                value={mode}
                onChange={(e) => {
                  if (e.target.value === 'selected') {
                    // start from the default, so it can be widened or narrowed
                    setProfiles(defaultRule?.profileIds ?? []);
                  } else if (e.target.value === 'all' && userId) {
                    setProfiles(null);
                  } else {
                    setEdited(others);
                  }
                }}
              >
                {userId && (
                  <option value="inherit">
                    {intl.formatMessage(messages.inherit)}
                  </option>
                )}
                <option value="all">{intl.formatMessage(messages.all)}</option>
                <option value="selected">
                  {intl.formatMessage(messages.selected)}
                </option>
              </select>
              {mode === 'inherit' && (
                <p className="mt-2 text-sm text-gray-500">
                  {intl.formatMessage(messages.currentDefault, {
                    profiles: describe(server, defaultRule),
                  })}
                </p>
              )}
              {selected && !server.profiles && (
                <p className="mt-2 text-sm text-red-400">
                  {intl.formatMessage(messages.unreachable)}
                </p>
              )}
              {selected &&
                server.profiles?.map((profile) => {
                  const isDefault = server.defaultProfileIds.includes(
                    profile.id
                  );
                  const checked = isDefault || selected.includes(profile.id);

                  return (
                    <div key={profile.id} className="ml-4 mt-2 flex">
                      <input
                        id={`${key}-${profile.id}`}
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        disabled={isDefault}
                        onChange={() =>
                          setProfiles(
                            checked
                              ? selected.filter((id) => id !== profile.id)
                              : [...selected, profile.id]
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
