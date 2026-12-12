import { useRef, useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { CheckCircle, CheckCircleSolid, Eye, EyeClosed, NavArrowLeft } from 'iconoir-react-native';

import { Text, spacing, textStyles, usePlaceholderTypography, useSpotlightTheme } from '@spotlight/design-system';

import { APPLE_SIGN_IN_NOT_SET_UP_MESSAGE } from '@/features/auth/auth-models';

import { AppleLogo, GoogleLogo } from './social-icons';
import {
  PRIVACY_POLICY_URL,
  TERMS_OF_USE_URL,
  openLegalUrl,
} from '@/features/auth/legal-links';

/**
 * Presentational building blocks shared by the light-theme email-auth screens
 * (Figma 2161:6847 "Log In" / 2170:7283 "Password Reset"). All are prop-driven;
 * none own navigation or async state. Colors are tuned for the white surface.
 */

type SecondaryFieldProps = Omit<TextInputProps, 'style'> & {
  /**
   * Floating mini-label shown above the value once the field is non-empty
   * (Figma 216:147 — Overline, uppercase gray500, e.g. "EMAIL"). Falls back to the
   * uppercased placeholder when omitted.
   */
  label?: string;
  testID?: string;
  trailing?: ReactNode;
  value?: string;
};

/** Underline input: 48px row, single gray300 bottom border, floating label. */
export function SecondaryField({
  label,
  placeholder,
  testID,
  trailing,
  value,
  ...inputProps
}: SecondaryFieldProps) {
  const theme = useSpotlightTheme();
  const showLabel = (value ?? '').length > 0;
  const labelText = (label ?? placeholder ?? '').toUpperCase();
  const { onChangeText, placeholderStyle } = usePlaceholderTypography({ ...inputProps, value });
  const inputRef = useRef<TextInput>(null);

  return (
    // The whole 48pt row focuses the field, not just the 21pt text line.
    <Pressable
      accessible={false}
      onPress={() => inputRef.current?.focus()}
      style={[styles.fieldShell, { borderBottomColor: theme.colors.gray300 }]}
    >
      <View style={styles.fieldColumn}>
        {showLabel && labelText ? (
          <Text style={[styles.fieldLabel, { color: theme.colors.gray500 }]}>{labelText}</Text>
        ) : null}
        <TextInput
          ref={inputRef}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.gray600}
          style={[styles.input, placeholderStyle, { color: theme.colors.gray900 }]}
          testID={testID}
          value={value}
          {...inputProps}
          onChangeText={onChangeText}
        />
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </Pressable>
  );
}

type PasswordFieldProps = Omit<SecondaryFieldProps, 'trailing' | 'secureTextEntry'> & {
  toggleTestID?: string;
};

export function PasswordField({
  placeholder = 'Password',
  testID,
  toggleTestID,
  value,
  ...inputProps
}: PasswordFieldProps) {
  const theme = useSpotlightTheme();
  const [visible, setVisible] = useState(false);

  return (
    <SecondaryField
      autoCapitalize="none"
      autoCorrect={false}
      placeholder={placeholder}
      secureTextEntry={!visible}
      testID={testID}
      trailing={
        <Pressable
          accessibilityLabel={visible ? 'Hide password' : 'Show password'}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setVisible((prev) => !prev)}
          testID={toggleTestID}
        >
          {visible ? (
            <Eye color={theme.colors.gray400} height={24} width={24} />
          ) : (
            <EyeClosed color={theme.colors.gray400} height={24} width={24} />
          )}
        </Pressable>
      }
      value={value}
      {...inputProps}
    />
  );
}

type PrimaryButtonProps = {
  disabled?: boolean;
  label: string;
  leadingIcon?: ReactNode;
  onPress: () => void;
  testID?: string;
};

/** Filled CTA: 40px tall, radius 8; enabled = gray900/black, disabled = gray200. */
export function PrimaryButton({
  disabled = false,
  label,
  leadingIcon,
  onPress,
  testID,
}: PrimaryButtonProps) {
  const theme = useSpotlightTheme();
  const background = disabled ? theme.colors.gray200 : theme.colors.gray900;
  const labelColor = disabled ? theme.colors.gray500 : theme.colors.gray0;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: pressed && !disabled ? 0.9 : 1 },
      ]}
      testID={testID}
    >
      {leadingIcon ? <View style={styles.buttonIcon}>{leadingIcon}</View> : null}
      <Text style={[styles.buttonLabel, { color: labelColor }]}>{label}</Text>
    </Pressable>
  );
}

type SecondaryActionButtonProps = {
  label: string;
  leadingIcon?: ReactNode;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
};

/** Outline action (Google / Apple / Sign Up): white fill, gray200 border. */
export function SecondaryActionButton({
  label,
  leadingIcon,
  disabled = false,
  onPress,
  testID,
}: SecondaryActionButtonProps) {
  const theme = useSpotlightTheme();

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: theme.colors.gray0,
          borderColor: theme.colors.gray200,
          borderWidth: 1,
          opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
        },
      ]}
      testID={testID}
    >
      {leadingIcon ? <View style={styles.buttonIcon}>{leadingIcon}</View> : null}
      <Text style={[styles.buttonLabelOutline, { color: theme.colors.gray900 }]}>{label}</Text>
    </Pressable>
  );
}

type TertiaryButtonProps = {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  testID?: string;
};

export function TertiaryButton({ disabled = false, label, onPress, testID }: TertiaryButtonProps) {
  const theme = useSpotlightTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tertiaryButton,
        { opacity: disabled ? 0.5 : pressed ? 0.7 : 1 },
      ]}
      testID={testID}
    >
      <Text style={[styles.tertiaryLabel, { color: theme.colors.gray900 }]}>{label}</Text>
    </Pressable>
  );
}

/** Screen section title, e.g. "LOG IN" / "SIGN UP" / "PASSWORD RESET" (Body-large). */
export function AuthSectionTitle({ children }: { children: string }) {
  const theme = useSpotlightTheme();
  return (
    <Text style={[styles.sectionTitle, { color: theme.colors.gray900 }]}>{children}</Text>
  );
}

/** "──── OR ────" divider between email auth and the social buttons. */
export function OrDivider() {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.divider}>
      <View style={[styles.dividerLine, { backgroundColor: theme.colors.gray100 }]} />
      <Text style={[styles.dividerLabel, { color: theme.colors.gray500 }]}>OR</Text>
      <View style={[styles.dividerLine, { backgroundColor: theme.colors.gray100 }]} />
    </View>
  );
}

/**
 * Bottom terms/privacy line (Figma 2161:6738). Both links open the hosted
 * legal pages (`legal-links.ts`) — App Review requires them to be functional,
 * not just styled.
 */
export function TermsFooter() {
  const theme = useSpotlightTheme();
  return (
    <Text style={[styles.terms, { color: theme.colors.gray600 }]}>
      By signing up, you confirm to have read and agree to our{' '}
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(TERMS_OF_USE_URL)}
        style={styles.termsLink}
        suppressHighlighting
        testID="auth-terms-link"
      >
        Terms of Use
      </Text>{' '}
      and{' '}
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(PRIVACY_POLICY_URL)}
        style={styles.termsLink}
        suppressHighlighting
        testID="auth-privacy-link"
      >
        Privacy Policy
      </Text>
      .
    </Text>
  );
}

export type PasswordRule = {
  label: string;
  satisfied: boolean;
};

export function buildPasswordRules(password: string): PasswordRule[] {
  return [
    { label: 'Contains 8 characters', satisfied: password.length >= 8 },
    { label: 'Contains at least one number', satisfied: /\d/.test(password) },
    { label: 'Contains at least one special character', satisfied: /[^A-Za-z0-9]/.test(password) },
  ];
}

/** Checklist of password requirements (Figma 2368:44040 — 16px check, 13px text). */
export function PasswordRules({ rules, testID }: { rules: PasswordRule[]; testID?: string }) {
  const theme = useSpotlightTheme();

  return (
    <View style={styles.rules} testID={testID}>
      {rules.map((rule) => (
        <View key={rule.label} style={styles.ruleRow}>
          {rule.satisfied ? (
            <CheckCircleSolid color={theme.colors.gray700} height={16} width={16} />
          ) : (
            <CheckCircle color={theme.colors.gray300} height={16} width={16} />
          )}
          <Text style={[styles.ruleLabel, { color: theme.colors.gray600 }]}>{rule.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Sentence-case step heading with an optional gray subtitle (email-first flow). */
export function AuthHeading({ subtitle, title }: { subtitle?: string; title: string }) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.headingTitle, { color: theme.colors.gray900 }]}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={[styles.headingSubtitle, { color: theme.colors.gray600 }]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

/** "← ash@gmail.com": the typed email on step 2, tapping returns to step 1. */
export function AuthEmailBackChip({
  email,
  onPress,
  testID,
}: {
  email: string;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityLabel={`Change email, ${email}`}
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.emailChip, { opacity: pressed ? 0.7 : 1 }]}
      testID={testID}
    >
      <NavArrowLeft color={theme.colors.gray900} height={16} width={16} />
      <Text numberOfLines={1} style={[styles.emailChipLabel, { color: theme.colors.gray900 }]}>
        {email}
      </Text>
    </Pressable>
  );
}

type SocialAuthButtonsProps = {
  isBusy: boolean;
  onApple: () => void;
  onGoogle: () => void;
  showApple: boolean;
  showGoogle?: boolean;
};

export function SocialAuthButtons({
  isBusy,
  onApple,
  onGoogle,
  showApple,
  showGoogle = true,
}: SocialAuthButtonsProps) {
  return (
    <View style={styles.socialButtons}>
      {showGoogle ? (
        <SecondaryActionButton
          disabled={isBusy}
          label="Continue with Google"
          leadingIcon={<GoogleLogo size={16} />}
          onPress={onGoogle}
          testID="auth-google-button"
        />
      ) : null}
      {showApple ? (
        <SecondaryActionButton
          disabled={isBusy}
          label="Continue with Apple"
          leadingIcon={<AppleLogo size={16} />}
          onPress={onApple}
          testID="auth-apple-button"
        />
      ) : null}
    </View>
  );
}

/**
 * The shared auth error line. When Apple isn't set up on the device, Google is
 * the next step, so it's promoted to a filled button right under the error.
 */
export function AuthErrorBlock({
  isBusy,
  message,
  onGoogle,
}: {
  isBusy: boolean;
  message: string | null | undefined;
  onGoogle: () => void;
}) {
  if (!message) {
    return null;
  }
  return (
    <View style={styles.errorBlock}>
      <AuthErrorLine message={message} />
      {message === APPLE_SIGN_IN_NOT_SET_UP_MESSAGE ? (
        <PrimaryButton
          disabled={isBusy}
          label="Continue with Google"
          leadingIcon={<GoogleLogo size={16} />}
          onPress={onGoogle}
          testID="auth-apple-recovery-google"
        />
      ) : null}
    </View>
  );
}

export function AuthErrorLine({ message }: { message: string }) {
  const theme = useSpotlightTheme();

  return (
    <Text style={[styles.errorLine, { color: theme.colors.danger }]}>{message}</Text>
  );
}

// Sizes track the current Figma frames (4255:88306-89139): 40px buttons with
// Body-medium labels on filled, tertiary, and outline alike; fields stay at
// 48px. Type comes from the library roles in `textStyles`; call sites set color.
const { lineHeight: _bodyLineHeight, ...singleLineBody } = textStyles.body;

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  buttonIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Figma button instances (36:654/656/667/705) carry Body-medium.
  buttonLabel: {
    ...textStyles.bodyMedium,
  },
  buttonLabelOutline: {
    ...textStyles.bodyMedium,
  },
  divider: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  // "OR" is Label 14 gray-500 on the Log In frame (4255:88306).
  dividerLabel: {
    ...textStyles.label,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  emailChip: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xxxs,
    maxWidth: '100%',
  },
  emailChipLabel: {
    ...textStyles.bodyMedium,
    flexShrink: 1,
  },
  errorBlock: {
    gap: spacing.xs,
  },
  errorLine: {
    ...textStyles.captionMedium,
  },
  fieldColumn: {
    flex: 1,
    justifyContent: 'center',
  },
  // Floating uppercase mini-label above a filled field — Overline.
  fieldLabel: {
    ...textStyles.overline,
  },
  fieldShell: {
    alignItems: 'center',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 8,
    height: 48,
    paddingRight: 4,
  },
  heading: {
    gap: spacing.xxxs,
  },
  headingSubtitle: {
    ...textStyles.body,
  },
  headingTitle: {
    ...textStyles.titleXlarge,
  },
  // Body per the Figma input spec (2161:1636) MINUS its lineHeight: on iOS a
  // lineHeight near the fontSize clips the custom font's descenders inside
  // TextInput (the "cut off text" bug); let the font's own metrics size the
  // line, with minHeight guarding the row.
  input: {
    ...singleLineBody,
    minHeight: 21,
    padding: 0,
  },
  ruleLabel: {
    ...textStyles.caption,
  },
  ruleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  rules: {
    gap: 6,
  },
  // "LOG IN" / "SIGN UP" / "PASSWORD RESET" — Body-large (the only Body-large in the file).
  sectionTitle: {
    ...textStyles.bodyLarge,
  },
  socialButtons: {
    gap: spacing.xs,
  },
  // Terms / Privacy footer — Overline 12 Regular.
  terms: {
    ...textStyles.overline,
    textAlign: 'center',
  },
  termsLink: {
    textDecorationLine: 'underline',
  },
  tertiaryButton: {
    alignItems: 'center',
    height: 40,
    justifyContent: 'center',
  },
  tertiaryLabel: {
    ...textStyles.bodyMedium,
  },
  trailing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidLookingEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

export type { SecondaryFieldProps };
