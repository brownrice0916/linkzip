import assert from 'node:assert/strict';
import test from 'node:test';
import {
  announcementDurationToSliderValue,
  announcementSliderValueToDuration,
  getAnnouncementBannerDuration,
  getAnnouncementBannerSettings,
  shouldShowAnnouncementBanner,
} from '../src/domain/announcementBanner.ts';

test('keeps existing profiles hidden until the announcement is enabled', () => {
  assert.equal(getAnnouncementBannerSettings(undefined).enabled, false);
  assert.equal(shouldShowAnnouncementBanner(undefined), false);
  assert.equal(shouldShowAnnouncementBanner({
    enabled: true,
    text: '   ',
    backgroundColor: '#000000',
    textColor: '#FFFFFF',
    speed: 'normal',
  }), false);
});

test('keeps the three legacy speed choices working', () => {
  assert.equal(getAnnouncementBannerDuration('slow'), 24);
  assert.equal(getAnnouncementBannerDuration('normal'), 16);
  assert.equal(getAnnouncementBannerDuration('fast'), 10);
});

test('supports a custom ticker duration from very slow to fast', () => {
  assert.equal(getAnnouncementBannerDuration({ speed: 'normal', durationSeconds: 60 }), 60);
  assert.equal(getAnnouncementBannerDuration({ speed: 'normal', durationSeconds: 36 }), 36);
  assert.equal(getAnnouncementBannerDuration({ speed: 'normal', durationSeconds: 8 }), 8);
  assert.equal(getAnnouncementBannerDuration({ speed: 'normal', durationSeconds: 100 }), 60);
  assert.equal(getAnnouncementBannerDuration({ speed: 'normal', durationSeconds: 1 }), 8);
});

test('maps the slider left-to-right from very slow to fast', () => {
  assert.equal(announcementDurationToSliderValue(60), 8);
  assert.equal(announcementSliderValueToDuration(8), 60);
  assert.equal(announcementDurationToSliderValue(8), 60);
  assert.equal(announcementSliderValueToDuration(60), 8);
});
