import Modal from '@app/components/Common/Modal';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import type { RequestQualityResponse } from '@server/interfaces/api/requestInterfaces';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.RequestList.ChangeQualityModal', {
  changequality: 'Change Quality',
  qualityprofile: 'Quality Profile',
  searchhint:
    'A new search starts right away. Files you already have are only replaced if the new profile counts the result as an upgrade.',
  wholeseries:
    'The profile applies to the whole series, not only your seasons.',
  success: 'Quality changed to {profile}.',
  failed: 'Something went wrong while changing the quality.',
});

interface ChangeQualityModalProps {
  show: boolean;
  requestId: number;
  type: 'movie' | 'tv';
  title: string;
  onCancel: () => void;
  onComplete: () => void;
}

const errorMessage = (e: unknown): string | undefined =>
  axios.isAxiosError(e) ? e.response?.data?.message : undefined;

const ChangeQualityModal = ({
  show,
  requestId,
  type,
  title,
  onCancel,
  onComplete,
}: ChangeQualityModalProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [selected, setSelected] = useState<number | null>(null);
  const [isSaving, setSaving] = useState(false);
  const { data, error } = useSWR<RequestQualityResponse>(
    show ? `/api/v1/request/${requestId}/quality` : null,
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const profileId = selected ?? data?.currentProfileId;

  const close = () => {
    setSelected(null);
    onCancel();
  };

  const save = async () => {
    setSaving(true);
    try {
      await axios.put(`/api/v1/request/${requestId}/quality`, { profileId });
      addToast(
        intl.formatMessage(messages.success, {
          profile: data?.profiles.find((p) => p.id === profileId)?.name,
        }),
        { appearance: 'success', autoDismiss: true }
      );
      setSelected(null);
      onComplete();
    } catch (e) {
      addToast(errorMessage(e) ?? intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Transition
      as="div"
      enter="transition-opacity duration-300"
      enterFrom="opacity-0"
      enterTo="opacity-100"
      leave="transition-opacity duration-300"
      leaveFrom="opacity-100"
      leaveTo="opacity-0"
      show={show}
    >
      <Modal
        loading={!data && !error}
        title={intl.formatMessage(messages.changequality)}
        subTitle={title}
        onCancel={close}
        onOk={error ? undefined : save}
        okText={intl.formatMessage(
          isSaving ? globalMessages.saving : globalMessages.save
        )}
        okDisabled={isSaving || !data || profileId === data.currentProfileId}
      >
        {error ? (
          <p>{errorMessage(error) ?? intl.formatMessage(messages.failed)}</p>
        ) : (
          <>
            <label htmlFor="quality-profile">
              {intl.formatMessage(messages.qualityprofile)}
            </label>
            <select
              id="quality-profile"
              value={profileId}
              onChange={(e) => setSelected(Number(e.target.value))}
              className="mt-1 border-gray-700 bg-gray-800"
            >
              {data?.profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
            <p className="mt-3 text-sm text-gray-400">
              {intl.formatMessage(messages.searchhint)}
              {type === 'tv' && ` ${intl.formatMessage(messages.wholeseries)}`}
            </p>
          </>
        )}
      </Modal>
    </Transition>
  );
};

export default ChangeQualityModal;
