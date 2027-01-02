use std::env;

use anyhow::{Context, Result, anyhow};
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, Tag, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};

fn key(bytes: &[u8]) -> Result<LessSafeKey> {
    UnboundKey::new(&AES_256_GCM, bytes)
        .map(LessSafeKey::new)
        .map_err(|_| anyhow!("APP_ENCRYPTION_KEY must decode to 32 bytes"))
}

fn configured_key() -> Result<LessSafeKey> {
    let raw = env::var("APP_ENCRYPTION_KEY").context("APP_ENCRYPTION_KEY is required")?;
    key(&STANDARD
        .decode(raw.trim())
        .context("Invalid APP_ENCRYPTION_KEY encoding")?)
}

pub fn open_secret(encoded: &str) -> Result<String> {
    open(&configured_key()?, encoded)
}

pub fn seal_secret(value: &str) -> Result<String> {
    let mut nonce = [0; NONCE_LEN];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| anyhow!("Could not generate secret nonce"))?;
    seal(&configured_key()?, value, nonce)
}

fn open(key: &LessSafeKey, encoded: &str) -> Result<String> {
    let mut raw = STANDARD
        .decode(encoded)
        .context("Invalid worker secret encoding")?;
    let (nonce, remainder) = raw
        .split_at_mut_checked(NONCE_LEN)
        .context("Invalid worker secret length")?;
    let (tag, ciphertext) = remainder
        .split_at_mut_checked(AES_256_GCM.tag_len())
        .context("Invalid worker secret length")?;
    let nonce = Nonce::try_assume_unique_for_key(nonce)
        .map_err(|_| anyhow!("Invalid worker secret nonce"))?;
    let tag = Tag::try_from(&*tag).map_err(|_| anyhow!("Invalid worker secret tag"))?;
    let plaintext = key
        .open_in_place_separate_tag(nonce, Aad::empty(), tag, ciphertext, 0..)
        .map_err(|_| anyhow!("Could not open worker secret"))?;
    Ok(std::str::from_utf8(plaintext)
        .context("Worker secret is not UTF-8")?
        .to_owned())
}

fn seal(key: &LessSafeKey, value: &str, nonce: [u8; NONCE_LEN]) -> Result<String> {
    let mut ciphertext = value.as_bytes().to_vec();
    let tag = key
        .seal_in_place_separate_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::empty(),
            &mut ciphertext,
        )
        .map_err(|_| anyhow!("Could not seal worker secret"))?;
    // Match the TypeScript database envelope: nonce, authentication tag, ciphertext.
    Ok(STANDARD.encode([nonce.as_slice(), tag.as_ref(), &ciphertext].concat()))
}

#[cfg(test)]
mod tests {
    use super::{key, open, seal};

    #[test]
    fn reads_and_writes_the_node_envelope() {
        let compatibility_fixture = "AQEBAQEBAQEBAQEBS1WzRdDsvM8ghUp9eLecOQEvqA8UqZph8Q==";
        let fixture_key = key(&[0; 32]).unwrap();
        assert_eq!(
            open(&fixture_key, compatibility_fixture).unwrap(),
            "token ✓"
        );
        assert_eq!(
            seal(&fixture_key, "token ✓", [1; 12]).unwrap(),
            compatibility_fixture
        );
        assert!(open(&key(&[1; 32]).unwrap(), compatibility_fixture).is_err());
        assert!(open(&fixture_key, "AQEBAQ==").is_err());
    }
}
