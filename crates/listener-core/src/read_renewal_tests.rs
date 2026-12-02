use super::*;
use futures_util::future::join_all;
use std::cell::Cell;
use tokio::sync::{oneshot, Barrier};

fn credentials(uin: &str, key: &str) -> Credentials {
    Credentials {
        cookie: String::new(),
        uin: uin.into(),
        music_key: key.into(),
        login_type: 2,
        refresh: None,
    }
}

async fn with_account(test: impl AsyncFnOnce(&AppState)) {
    let directory = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let state = AppState::open(&directory).unwrap();
    state
        .session_lock()
        .unwrap()
        .replace(Some(credentials("123", "old")));
    test(&state).await;
    drop(state);
    std::fs::remove_dir_all(directory).unwrap();
}

async fn run_read<T, F, R>(
    state: &AppState,
    read: impl Fn(Credentials) -> F,
    renew: impl FnOnce(Credentials) -> R,
    save: impl FnOnce(&Credentials) -> Result<()>,
) -> Result<T>
where
    F: Future<Output = Result<T>>,
    R: Future<Output = Result<Credentials>>,
{
    let snapshot = state.snapshot()?;
    state
        .run_read_with(&snapshot, read, || {
            state.renew_using(&snapshot, true, renew, save)
        })
        .await
}

fn expired() -> AppError {
    AppError::new("AUTH_EXPIRED", "登录已失效")
}

#[tokio::test]
async fn snapshots_are_bound_to_the_state_that_issued_them() {
    with_account(async |first| {
        let snapshot = first.snapshot().unwrap();
        with_account(async |second| {
            let read = second
                .run_read_at(&snapshot, async |_| -> Result<()> {
                    panic!("a foreign snapshot must not reach the QQ request");
                })
                .await;
            assert_eq!(read.unwrap_err().code, "SESSION_CHANGED");
            let track = serde_json::from_value(serde_json::json!({
                "id": 1, "mid": "a", "mediaMid": "", "title": "", "artist": "",
                "album": "", "cover": "", "duration": 1, "vip": false
            }))
            .unwrap();
            let write = record_play(second, &snapshot, track);
            assert_eq!(write.unwrap_err().code, "SESSION_CHANGED");
            assert!(get_history(second, &second.snapshot().unwrap())
                .unwrap()
                .is_empty());
        })
        .await;
        assert!(get_history(first, &snapshot).unwrap().is_empty());
    })
    .await;
}

async fn renew_ticket(mut auth: Credentials) -> Result<Credentials> {
    auth.music_key = "new".into();
    Ok(auth)
}

async fn read_account(auth: Credentials) -> Result<String> {
    match auth.music_key.as_str() {
        "old" => Err(expired()),
        "new" => Ok(auth.uin),
        key => panic!("unexpected test ticket {key}"),
    }
}

#[tokio::test]
async fn expired_read_renews_and_retries_once() {
    with_account(async |state| {
        let reads = Cell::new(0);
        let saves = Cell::new(0);
        let result = run_read(
            state,
            async |auth| {
                reads.set(reads.get() + 1);
                read_account(auth).await
            },
            renew_ticket,
            |auth| {
                assert_eq!((auth.uin.as_str(), auth.music_key.as_str()), ("123", "new"));
                saves.set(saves.get() + 1);
                Ok(())
            },
        )
        .await
        .unwrap();
        assert_eq!(result, "123");
        assert_eq!((reads.get(), saves.get()), (2, 1));
        assert_eq!(state.snapshot().unwrap().credentials.music_key, "new");
    })
    .await;
}

#[tokio::test]
async fn simultaneous_expired_reads_share_one_renewal() {
    with_account(async |state| {
        let barrier = Barrier::new(8);
        let renewals = Cell::new(0);
        let saves = Cell::new(0);
        let results = join_all((0..8).map(|_| {
            run_read(
                state,
                async |auth: Credentials| {
                    if auth.music_key == "old" {
                        barrier.wait().await;
                    }
                    read_account(auth).await
                },
                async |auth| {
                    renewals.set(renewals.get() + 1);
                    tokio::task::yield_now().await;
                    renew_ticket(auth).await
                },
                |_| {
                    saves.set(saves.get() + 1);
                    Ok(())
                },
            )
        }))
        .await;
        for result in results {
            assert_eq!(result.unwrap(), "123");
        }
        assert_eq!((renewals.get(), saves.get()), (1, 1));
    })
    .await;
}

#[tokio::test]
async fn concurrent_reads_share_the_real_renewal_error_and_later_reads_can_recover() {
    with_account(async |state| {
        let barrier = Barrier::new(4);
        let reads = Cell::new(0);
        let renewals = Cell::new(0);
        let results = join_all((0..4).map(|_| {
            run_read(
                state,
                async |_| -> Result<()> {
                    reads.set(reads.get() + 1);
                    assert!(reads.get() <= 4, "a failed renewal must stop the read");
                    barrier.wait().await;
                    Err(expired())
                },
                async |_| {
                    renewals.set(renewals.get() + 1);
                    Err(AppError::new("NETWORK_TIMEOUT", "续期超时"))
                },
                |_| panic!("a failed renewal must not be saved"),
            )
        }))
        .await;
        for result in results {
            let error = result.unwrap_err();
            assert_eq!(
                (error.code.as_str(), error.message.as_str()),
                ("NETWORK_TIMEOUT", "续期超时")
            );
        }
        assert_eq!((reads.get(), renewals.get()), (4, 1));
        assert_eq!(state.snapshot().unwrap().credentials.music_key, "old");
        assert_eq!(
            run_read(state, read_account, renew_ticket, |_| Ok(()))
                .await
                .unwrap(),
            "123"
        );
    })
    .await;
}

#[tokio::test]
async fn account_change_during_renewal_cannot_save_old_credentials() {
    with_account(async |state| {
        let (started, renewing) = oneshot::channel();
        let (switched, resume) = oneshot::channel();
        let read = run_read(
            state,
            read_account,
            async |auth| {
                started.send(()).unwrap();
                resume.await.unwrap();
                renew_ticket(auth).await
            },
            |_| panic!("a previous account's renewal must not be saved"),
        );
        let (result, ()) = tokio::join!(read, async {
            renewing.await.unwrap();
            state
                .session_lock()
                .unwrap()
                .replace(Some(credentials("456", "other")));
            switched.send(()).unwrap();
        });
        assert_eq!(result.unwrap_err().code, "SESSION_CHANGED");
        let current = state.snapshot().unwrap().credentials;
        assert_eq!(
            (current.uin.as_str(), current.music_key.as_str()),
            ("456", "other")
        );
    })
    .await;
}

#[tokio::test]
async fn second_expired_response_is_returned_without_another_renewal() {
    with_account(async |state| {
        let reads = Cell::new(0);
        let result = run_read(
            state,
            async |_| -> Result<()> {
                reads.set(reads.get() + 1);
                Err(expired())
            },
            renew_ticket,
            |_| Ok(()),
        )
        .await;
        assert_eq!(result.unwrap_err().code, "AUTH_EXPIRED");
        assert_eq!(reads.get(), 2);
    })
    .await;
}

#[tokio::test]
async fn failed_keychain_save_keeps_the_old_ticket_and_stops_the_retry() {
    with_account(async |state| {
        let result = run_read(
            state,
            async |auth: Credentials| -> Result<()> {
                assert_eq!(auth.music_key, "old");
                Err(expired())
            },
            renew_ticket,
            |_| Err(AppError::new("KEYCHAIN_ERROR", "钥匙串写入失败")),
        )
        .await;
        let error = result.unwrap_err();
        assert_eq!(
            (error.code.as_str(), error.message.as_str()),
            ("KEYCHAIN_ERROR", "钥匙串写入失败")
        );
        assert_eq!(state.snapshot().unwrap().credentials.music_key, "old");
    })
    .await;
}

#[tokio::test]
async fn account_change_during_the_retried_read_rejects_its_result() {
    with_account(async |state| {
        let result = run_read(
            state,
            async |auth| {
                let account = read_account(auth).await?;
                state.session_lock().unwrap().replace(None);
                Ok(account)
            },
            renew_ticket,
            |_| Ok(()),
        )
        .await;
        assert_eq!(result.unwrap_err().code, "SESSION_CHANGED");
    })
    .await;
}

#[tokio::test]
async fn non_auth_read_error_is_returned_without_renewing() {
    with_account(async |state| {
        let error = run_read(
            state,
            async |_| -> Result<()> { Err(AppError::new("QQ_REQUEST_FAILED", "请求失败")) },
            async |_| panic!("only an expired read can renew"),
            |_| panic!("no credentials to save"),
        )
        .await
        .unwrap_err();
        assert_eq!(
            (error.code.as_str(), error.message.as_str()),
            ("QQ_REQUEST_FAILED", "请求失败")
        );
    })
    .await;
}

#[tokio::test]
async fn queued_catalog_read_rejects_a_changed_session_before_contacting_qq() {
    with_account(async |state| {
        let snapshot = state.snapshot().unwrap();
        let favorites = state.favorites.lock().await;
        let (result, ()) = tokio::join!(get_saved_catalog_core(state, &snapshot), async {
            state
                .session_lock()
                .unwrap()
                .replace(Some(credentials("456", "other")));
            drop(favorites);
        });
        assert_eq!(result.unwrap_err().code, "SESSION_CHANGED");
    })
    .await;
}
