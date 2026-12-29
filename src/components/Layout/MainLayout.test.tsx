/** @jest-environment jsdom */

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

import { renderWithProviders } from '~/tests/helpers/render';
import { createMockRouter } from '~/tests/helpers/router';
import MainLayout from './MainLayout';

it('marks the active navigation section for nested routes', () => {
  renderWithProviders(
    <MainLayout title="Overview">
      <p>Content</p>
    </MainLayout>,
    {
      router: createMockRouter({ pathname: '/groups/[groupId]', asPath: '/groups/7' }),
    },
  );
  expect(screen.getByText('Content')).toBeInTheDocument();
  screen.getAllByRole('link', { name: 'Groups' }).forEach((link) => {
    expect(link).toHaveAttribute('href', '/groups');
    expect(link.querySelector('span')).toHaveClass('text-primary');
  });
  screen.getAllByRole('link', { name: 'Balances' }).forEach((link) => {
    expect(link.querySelector('span')).not.toHaveClass('text-primary');
  });
});

it('lights up a tapped section before its page opens, and goes back if it fails', () => {
  const router = createMockRouter({ pathname: '/balances' });
  const listeners = new Map<string, () => void>();
  router.events.on = (event, listener) => void listeners.set(event, listener);
  // Never finishes, like a slow connection
  router.push = () => new Promise(() => undefined);
  renderWithProviders(
    <MainLayout title="Overview">
      <p>Content</p>
    </MainLayout>,
    { router },
  );
  const isLit = (name: string) =>
    screen
      .getAllByRole('link', { name })
      .every((link) => link.querySelector('span')!.classList.contains('text-primary'));

  fireEvent.click(screen.getAllByRole('link', { name: 'Account' }).at(-1)!);
  expect(isLit('Account')).toBe(true);
  expect(isLit('Balances')).toBe(false);

  const onError = listeners.get('routeChangeError')!;
  act(() => onError());
  expect(isLit('Account')).toBe(false);
  expect(isLit('Balances')).toBe(true);
});
