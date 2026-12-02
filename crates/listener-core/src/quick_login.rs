use crate::{
    begin_login, complete_login,
    error::{AppError, Result},
    login,
    models::Profile,
    AppState,
};
use std::sync::MutexGuard;

pub(super) struct Pending {
    generation: u64,
    session_generation: u64,
    oauth_state: String,
}

#[derive(serde::Serialize)]
pub struct QuickLoginUrl {
    url: String,
    generation: u64,
}

fn pending(state: &AppState) -> Result<MutexGuard<'_, Option<Pending>>> {
    state
        .quick_login
        .lock()
        .map_err(|_| AppError::new("SESSION_ERROR", "授权状态异常，请重新启动应用。"))
}

pub fn quick_login(state: &AppState) -> Result<QuickLoginUrl> {
    let generation = begin_login(state)?;
    let oauth_state = uuid::Uuid::new_v4().to_string();
    let url = login::qq_authorize_url(&oauth_state);
    *pending(state)? = Some(Pending {
        generation,
        oauth_state,
        session_generation: state.session_lock()?.generation,
    });
    Ok(QuickLoginUrl {
        url: url.into(),
        generation,
    })
}

pub async fn finish_quick_login(
    state: &AppState,
    callback: String,
    generation: u64,
) -> Result<Option<Profile>> {
    let request = pending(state)?
        .take_if(|p| p.generation == generation)
        .ok_or_else(|| AppError::new("LOGIN_CANCELLED", "本次授权已取消。"))?;
    let credentials =
        login::authorize_from_callback(&state.qq, &callback, &request.oauth_state).await?;
    complete_login(
        state,
        generation,
        request.session_generation,
        None,
        credentials,
    )
    .await
}
