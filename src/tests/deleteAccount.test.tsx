/** @jest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';

import { DeleteAccount } from '~/components/Account/DeleteAccount';
import { renderWithProviders } from '~/tests/helpers/render';

const mockDelete = jest.fn();
const mockDebtsQuery = jest.fn();
jest.mock('~/utils/api', () => ({
  api: {
    user: {
      deleteAccount: { useMutation: () => ({ mutateAsync: mockDelete }) },
      getOutstandingDebts: { useQuery: () => mockDebtsQuery() },
    },
  },
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

const debtsQuery = (data: unknown, state = {}) => ({
  data,
  isFetching: false,
  isError: false,
  refetch: jest.fn().mockResolvedValue(undefined),
  ...state,
});

describe('DeleteAccount', () => {
  beforeEach(() => mockDebtsQuery.mockReturnValue(debtsQuery([])));

  it('lists who owes whom instead of offering deletion while anything is owed', () => {
    const [me, ann, ben] = [
      { id: 1, name: 'Me', email: null },
      { id: 2, name: 'Ann', email: null },
      { id: 3, name: 'Ben', email: null },
    ];
    mockDebtsQuery.mockReturnValue(
      debtsQuery([
        { debtor: me, creditor: ann, currency: 'USD', amount: 1250n },
        { debtor: ben, creditor: me, currency: 'USD', amount: 300n },
      ]),
    );
    renderWithProviders(<DeleteAccount userId={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByText('You owe Ann $12.5')).toBeVisible();
    expect(screen.getByText('Ben owes you $3')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Permanently delete account' })).toBeNull();
  });

  it.each([
    ['is running', debtsQuery(undefined, { isFetching: true })],
    ['failed', debtsQuery(undefined, { isError: true })],
  ])('does not allow deletion while the check %s', (_, query) => {
    mockDebtsQuery.mockReturnValue(query);
    renderWithProviders(<DeleteAccount userId={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('button', { name: 'Permanently delete account' })).toBeDisabled();
  });

  it('explains retained history and cancels without deleting', () => {
    renderWithProviders(<DeleteAccount userId={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('outstanding balances');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('keeps the dialog open after failure and allows retry', async () => {
    mockDelete.mockRejectedValue(new Error('Unavailable'));
    renderWithProviders(<DeleteAccount userId={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const confirm = screen.getByRole('button', { name: 'Permanently delete account' });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(2));
  });

  it('prevents duplicate submission and dismissal while deletion is pending', async () => {
    let rejectDeletion: (reason: Error) => void = () => {
      throw new Error('Deletion did not start');
    };
    mockDelete.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectDeletion = reject;
        }),
    );
    renderWithProviders(<DeleteAccount userId={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const confirm = screen.getByRole('button', { name: 'Permanently delete account' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(mockDelete).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeVisible();
    rejectDeletion(new Error('Unavailable'));
    await waitFor(() => expect(confirm).toBeEnabled());
  });
});
