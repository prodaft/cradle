from django.core.exceptions import ValidationError

from ..utils.validators import (
    MinimumDigitsValidator,
    MinimumLowercaseLettersValidator,
    MinimumSpecialCharacterValidator,
    MinimumUppercaseLettersValidator,
)
from .utils import UserTestCase


class MinimumUppercaseLettersValidatorTest(UserTestCase):
    def test_uppercase_validator_successful(self):
        tests = [
            ("aaaaaaa", 0),
            ("", 0),
            ("AaAaAAAa", 5),
            ("BACsfafAD", 2),
            ("basfaAAAa", 3),
            ("AaaFAf241", 2),
            ("!@3AdfaGADA", 3),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"):
                self.assertEqual(
                    MinimumUppercaseLettersValidator(tests[i][1]).validate(tests[i][0]),
                    None,
                )

    def test_uppercase_validator_unsuccessful(self):
        tests = [
            ("aaaaaaa", 1),
            ("", 1),
            ("AaAaAAAa", 6),
            ("BACsfafAD", 8),
            ("basfaAAAa", 20),
            ("AaaFAf241", 4),
            ("!@3AdfaGADA", 6),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"), self.assertRaises(ValidationError):
                MinimumUppercaseLettersValidator(tests[i][1]).validate(tests[i][0])


class MinimumLowercaseLettersValidatorTest(UserTestCase):
    def test_lowercase_validator_successful(self):
        tests = [
            ("password", 4),
            ("lowerENTITYletters", 6),
            ("mixEDentityLETters", 5),
            ("someLowerentity", 5),
            ("alllowerentity", 5),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"):
                self.assertEqual(
                    MinimumLowercaseLettersValidator(tests[i][1]).validate(tests[i][0]),
                    None,
                )

    def test_lowercase_validator_unsuccessful(self):
        tests = [
            ("PASSWORD", 1),
            ("P@SSW0RD", 1),
            ("NOLOWERENTITY", 3),
            ("FEWlOWERENTITY", 4),
            ("AlmosTALLUPPER", 5),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"), self.assertRaises(ValidationError):
                MinimumLowercaseLettersValidator(tests[i][1]).validate(tests[i][0])


class MinimumDigitsValidatorTest(UserTestCase):
    def test_digits_validator_successful(self):
        tests = [
            ("password123", 3),
            ("12345", 5),
            ("mix3dDigits1", 2),
            ("s0m3Digits", 1),
            ("many12345digits", 5),
            ("1w@nt2br3@kfr33", 2),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"):
                self.assertEqual(MinimumDigitsValidator(tests[i][1]).validate(tests[i][0]), None)

    def test_digits_validator_unsuccessful(self):
        tests = [
            ("password", 1),
            ("passw0rd", 2),
            ("d1g1t", 3),
            ("few123", 4),
            ("noDigitsHere", 1),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"), self.assertRaises(ValidationError):
                MinimumDigitsValidator(tests[i][1]).validate(tests[i][0])


class MinimumSpecialCharactersValidatorTest(UserTestCase):
    def test_special_validator_successful(self):
        tests = [
            ("p@ssw!rd#", 3),
            ("pa$$word@", 3),
            ("$pec!al#chars!", 3),
            ("symbo!#t3st$", 3),
            ("multiple!@#$%^&", 5),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"):
                self.assertEqual(
                    MinimumSpecialCharacterValidator(tests[i][1]).validate(tests[i][0]),
                    None,
                )

    def test_special_validator_unsuccessful(self):
        tests = [
            ("password", 1),
            ("pass@word", 2),
            ("p@ssword", 2),
            ("!special", 2),
            ("symbol@", 2),
        ]

        for i in range(0, len(tests)):
            with self.subTest(f"{i}"), self.assertRaises(ValidationError):
                MinimumSpecialCharacterValidator(tests[i][1]).validate(tests[i][0])


class PasswordRuleWordingTest(UserTestCase):
    def test_rules_for_one_character_are_singular(self):
        messages = {
            MinimumUppercaseLettersValidator(1): "Your password must contain at least 1 uppercase letter.",
            MinimumLowercaseLettersValidator(1): "Your password must contain at least 1 lowercase letter.",
            MinimumDigitsValidator(1): "Your password must contain at least 1 digit.",
            MinimumSpecialCharacterValidator(1): "Your password must contain at least 1 special character (!@#$%^&*).",
            MinimumDigitsValidator(2): "Your password must contain at least 2 digits.",
        }
        for validator, message in messages.items():
            with self.subTest(message=message):
                with self.assertRaises(ValidationError) as ctx:
                    validator.validate("")
                self.assertEqual(ctx.exception.messages, [message])
