/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useEffect, useState } from 'react';
import { InputNumber, Switch, Toast, Typography } from '@douyinfe/semi-ui-19';
import { SegmentPart } from '../../../components/segment/SegmentPart';
import { useActions, useSelector } from '../../../services/state/store';
import { useTranslation } from '../../../services/i18n/i18n.jsx';

const { Text } = Typography;

/** Mirrors lib/services/application/autoApplyConfig.js; the server enforces both. */
const DEFAULT_DAILY_LIMIT = 10;
const MAX_DAILY_LIMIT = 50;

/**
 * Switch for automatic applications, with the daily limit.
 *
 * Saved on change rather than with the page's save bar: it is a switch, and a switch that only
 * takes effect after a second click elsewhere is one somebody believes is on when it is not.
 *
 * @returns {React.ReactElement}
 */
export default function AutoApplySection() {
  const t = useTranslation();
  const actions = useActions();
  const stored = useSelector((state) => state.userSettings.settings?.auto_apply);
  const activeProfile = useSelector((state) => state.userSettings.settings?.active_profile);
  const enabled = stored?.enabled === true;
  const [limit, setLimit] = useState(stored?.dailyLimit ?? DEFAULT_DAILY_LIMIT);
  const [saving, setSaving] = useState(false);

  useEffect(() => setLimit(stored?.dailyLimit ?? DEFAULT_DAILY_LIMIT), [stored?.dailyLimit]);

  const save = async (next) => {
    setSaving(true);
    try {
      await actions.userSettings.setAutoApply(next);
      Toast.success(next.enabled ? t('settings.application.autoApplyOn') : t('settings.application.autoApplyOff'));
    } catch {
      Toast.error(t('settings.application.autoApplySaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SegmentPart name={t('settings.application.autoApply')} helpText={t('settings.application.autoApplyHelp')}>
      <div className="applicationPage__autoApply">
        <Switch
          checked={enabled}
          loading={saving}
          aria-label={t('settings.application.autoApply')}
          onChange={(checked) => save({ enabled: checked, dailyLimit: limit })}
        />
        <Text>{t('settings.application.autoApplyLimit')}</Text>
        <InputNumber
          min={1}
          max={MAX_DAILY_LIMIT}
          precision={0}
          value={limit}
          style={{ width: 90 }}
          onChange={(value) => setLimit(Number(value) || DEFAULT_DAILY_LIMIT)}
          onBlur={() => {
            if (stored?.dailyLimit !== limit && stored != null) save({ enabled, dailyLimit: limit });
          }}
        />
      </div>
      {enabled && (
        <Text type="tertiary" size="small">
          {activeProfile
            ? t('settings.application.autoApplyActiveAs', { name: activeProfile })
            : t('settings.application.autoApplyActive')}
        </Text>
      )}
    </SegmentPart>
  );
}
