/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useEffect, useRef, useState } from 'react';
import { Button, Dropdown, Modal, Toast, Tooltip } from '@douyinfe/semi-ui-19';
import { IconChevronLeft, IconDelete, IconRefresh, IconSend } from '@douyinfe/semi-icons';

import { IconCopy, IconExternal, IconMore, IconStar } from '../../../components/icons/StrokeIcons.jsx';
import { providerName } from '../listingFacts.js';
import { useTranslation } from '../../../services/i18n/i18n.jsx';
import { applyToListing } from '../../../services/applicationClient.js';
import { useSelector } from '../../../services/state/store.js';
import './ListingActionBar.less';

const APPLY_PROVIDERS = new Set(['livingInBerlin', 'adler', 'stadtUndLand']);

/**
 * The one row of controls the detail page acts through.
 *
 * Every button on this page used to carry the same visual weight, so "copy application letter" and
 * "delete listing" sat in the same register and, on a narrow viewport, at the same width. The bar
 * now has exactly one solid button - writing the letter, which is what the reader came to do, in
 * the red that is kept for that one action - one outlined secondary that leaves for the portal, two
 * quiet round icon buttons for the watch list and the menu, and the two destructive actions folded
 * into that menu where a wrong click costs a second step rather than a listing.
 *
 * On phones the bar leaves the top of the page and fixes itself to the bottom edge, where the
 * primary action takes the full width: the thumb is there and the header is not.
 *
 * @param {Object} props
 * @param {Object} props.listing - The row being shown.
 * @param {() => void} props.onBack
 * @param {() => void} props.onWatch
 * @param {() => void} props.onApply - Opens the application letter dialog.
 * @param {() => void} props.onDelete - Opens the deletion dialog (soft or hard).
 * @param {() => void} props.onReactivate
 * @param {() => void} [props.onOpenOriginal] - Called when the user clicks the portal link.
 * @param {(status: string) => void} [props.onApplied] - Called after a one-tap application was sent,
 *   with the listing's new status.
 * @param {boolean} [props.quickApplyRequested] - Open the quick-apply confirmation once, e.g. when
 *   the page was reached through the "Apply" button of a notification email.
 * @param {() => void} [props.onQuickApplyHandled] - Called once the requested confirmation was shown.
 * @returns {React.ReactElement}
 */
export default function ListingActionBar({
  listing,
  onBack,
  onWatch,
  onApply,
  onDelete,
  onReactivate,
  onOpenOriginal,
  onApplied,
  quickApplyRequested = false,
  onQuickApplyHandled,
}) {
  const t = useTranslation();
  const [applying, setApplying] = useState(false);
  const canQuickApply = APPLY_PROVIDERS.has(listing?.provider);
  const settings = useSelector((state) => state.userSettings.settings);
  // Who the application goes out as. Shown before sending, since several people share the account.
  const activeProfileName = settings?.applicant_profiles ? (settings?.active_profile ?? null) : null;
  const watched = listing?.isWatched === 1;
  const watchLabel = watched ? t('listing.detail.watched') : t('listing.detail.watch');
  // Naming the portal turns "open listing" from a promise into a destination, which matters for a
  // link that leaves the app.
  const openLabel = listing?.provider
    ? t('listing.detail.openInPortal', { portal: providerName(listing.provider) })
    : t('listing.detail.openListing');

  const runQuickApply = async () => {
    setApplying(true);
    try {
      const result = await applyToListing(listing.id);
      if (result.ok) {
        if (result.prefillUrl) {
          window.open(result.prefillUrl, '_blank', 'noopener');
          Toast.success(t('listing.application.prefilled'));
        } else {
          Toast.success(
            result.profileName
              ? t('listing.application.sentAs', { name: result.profileName })
              : t('listing.application.sent'),
          );
          if (result.listingStatus) onApplied?.(result.listingStatus);
        }
      } else {
        Toast.error(result.error || t('listing.application.sendFailed'));
      }
    } catch {
      Toast.error(t('listing.application.sendFailed'));
    } finally {
      setApplying(false);
    }
  };

  // Approve-per-listing: nothing is sent without this confirmation, which names the profile.
  const confirmQuickApply = () => {
    Modal.confirm({
      title: t('listing.application.quickApplyConfirmTitle'),
      content: activeProfileName
        ? t('listing.application.quickApplyConfirmAs', {
            name: activeProfileName,
            portal: providerName(listing.provider),
          })
        : t('listing.application.quickApplyConfirm', { portal: providerName(listing.provider) }),
      okText: t('listing.application.quickApply'),
      cancelText: t('listing.application.close'),
      onOk: runQuickApply,
    });
  };

  // Opened from an email link (`?apply=1`): ask once, as soon as the listing is there.
  const handledRequest = useRef(false);
  useEffect(() => {
    if (!quickApplyRequested || handledRequest.current || !listing?.id) return;
    handledRequest.current = true;
    if (canQuickApply) confirmQuickApply();
    onQuickApplyHandled?.();
  }, [quickApplyRequested, listing?.id, canQuickApply]);
  const overflow = (
    <Dropdown.Menu>
      {listing?.is_active === 0 && (
        <Dropdown.Item icon={<IconRefresh />} onClick={onReactivate}>
          {t('listing.detail.reactivate')}
        </Dropdown.Item>
      )}
      <Dropdown.Item icon={<IconDelete />} type="danger" onClick={onDelete}>
        {t('listing.detail.delete')}
      </Dropdown.Item>
    </Dropdown.Menu>
  );

  return (
    <div className="listing-actionbar">
      <Button
        className="listing-actionbar__back"
        icon={<IconChevronLeft />}
        onClick={onBack}
        theme="borderless"
        aria-label={t('listing.detail.back')}
      >
        <span className="listing-actionbar__back-label">{t('listing.detail.back')}</span>
      </Button>

      <div className="listing-actionbar__spacer" />

      <Tooltip content={watchLabel} position="bottom">
        <Button
          icon={<IconStar filled={watched} />}
          onClick={onWatch}
          theme="borderless"
          aria-label={watchLabel}
          aria-pressed={watched}
          className={`listing-actionbar__watch${watched ? ' listing-actionbar__watch--active' : ''}`}
        />
      </Tooltip>

      <a
        href={listing?.link}
        target="_blank"
        rel="noopener noreferrer"
        className="listing-actionbar__open"
        title={openLabel}
        onClick={() => onOpenOriginal?.()}
      >
        <IconExternal />
        <span className="listing-actionbar__open-label">{openLabel}</span>
      </a>

      {/* clickToHide, because Semi's Dropdown does not close itself: without it the menu stayed
          open on top of the deletion dialog it had just opened, and the only way out was a click
          somewhere else. Same fix, same reason as ListingActions, JobActions and MapPopupActions. */}
      <Dropdown trigger="click" position="bottomRight" clickToHide render={overflow}>
        <Button
          icon={<IconMore />}
          theme="borderless"
          aria-label={t('listing.detail.moreActions')}
          className="listing-actionbar__more"
        />
      </Dropdown>

      <span className="listing-actionbar__divider" aria-hidden="true" />

      <Button className="listing-actionbar__primary" icon={<IconCopy />} onClick={onApply} theme="solid" type="primary">
        {t('listing.application.action')}
      </Button>

      {canQuickApply && (
        <Button
          className="listing-actionbar__quick-apply"
          icon={<IconSend />}
          loading={applying}
          onClick={confirmQuickApply}
          theme="light"
          style={{ color: '#ff6b35', borderColor: '#ff6b35', marginLeft: 8 }}
        >
          {t('listing.application.quickApply')}
        </Button>
      )}
    </div>
  );
}

ListingActionBar.displayName = 'ListingActionBar';
