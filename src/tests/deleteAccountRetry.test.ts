import { type PrismaClient } from '@prisma/client';

import { deleteAccount } from '~/server/api/services/deleteAccount';

jest.mock('~/server/api/services/deleteAccountAvatar', () => ({
  deleteAccountAvatar: jest.fn().mockResolvedValue(undefined),
}));

const commitConflict = () =>
  Object.assign(new Error('TransactionWriteConflict'), { name: 'DriverAdapterError' });

const databaseWith = ($transaction: jest.Mock) => ({ $transaction }) as unknown as PrismaClient;

describe('deleteAccount', () => {
  it('should retry a conflict found while committing', async () => {
    const transaction = jest.fn().mockRejectedValueOnce(commitConflict()).mockResolvedValue(null);
    await deleteAccount(databaseWith(transaction), 1);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('should give up after three conflicts', async () => {
    const transaction = jest.fn().mockRejectedValue(commitConflict());
    await expect(deleteAccount(databaseWith(transaction), 1)).rejects.toThrow(
      'TransactionWriteConflict',
    );
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('should not retry other errors', async () => {
    const transaction = jest.fn().mockRejectedValue(new Error('Connection lost'));
    await expect(deleteAccount(databaseWith(transaction), 1)).rejects.toThrow('Connection lost');
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
