import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Api } from './api';

describe('Api read cache', () => {
  let api: Api;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(Api);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('answers a repeated read from memory', async () => {
    const first = api.cachedGet<{ tags: number }>('/tags');
    http.expectOne('/api/v1/tags').flush({ tags: 1 });
    expect(await first).toEqual({ tags: 1 });

    expect(await api.cachedGet('/tags')).toEqual({ tags: 1 });
    http.expectNone('/api/v1/tags');
  });

  it('forgets cached reads after any write', async () => {
    const read = api.cachedAction('list_members', { page: 1 });
    http.expectOne('/api/v1/actions/list_members').flush({ data: [] });
    await read;

    const write = api.write('revoke_session', { session_id: 's1' });
    http.expectOne('/api/v1/actions/revoke_session').flush({});
    await write;

    const again = api.cachedAction('list_members', { page: 1 });
    http.expectOne('/api/v1/actions/list_members').flush({ data: [{ id: 'u1' }] });
    expect(await again).toEqual({ data: [{ id: 'u1' }] });
  });

  it('does not keep failed reads', async () => {
    const failed = api.cachedGet('/merchants');
    http.expectOne('/api/v1/merchants').flush({}, { status: 500, statusText: 'Error' });
    await expect(failed).rejects.toBeTruthy();

    const retry = api.cachedGet('/merchants');
    http.expectOne('/api/v1/merchants').flush([]);
    expect(await retry).toEqual([]);
  });
});
