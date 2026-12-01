# frozen_string_literal: true

require "test_helper"

class Api::V1::FamilyMembersControllerTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @member = users(:family_member)
  end

  test "an administrator removes a member and their invitation" do
    invitation = @admin.family.invitations.create!(email: @member.email, role: "member", inviter: @admin)
    sign_in @admin

    assert_difference [ "User.count", "Invitation.count" ], -1 do
      delete api_v1_family_member_url(@member), as: :json
    end

    assert_response :success
    assert_equal true, response.parsed_body["removed"]
    assert_equal @member.id, response.parsed_body["id"]
    assert_raises(ActiveRecord::RecordNotFound) { User.find(@member.id) }
    assert_raises(ActiveRecord::RecordNotFound) { Invitation.find(invitation.id) }
  end

  test "administrators cannot remove themselves" do
    sign_in @admin

    assert_no_difference "User.count" do
      delete api_v1_family_member_url(@admin), as: :json
    end
    assert_response :unprocessable_entity
    assert_equal I18n.t("settings.profiles.destroy.cannot_remove_self"), response.parsed_body["message"]
  end

  test "members cannot remove anyone" do
    sign_in @member

    assert_no_difference "User.count" do
      delete api_v1_family_member_url(@admin), as: :json
    end
    assert_response :forbidden
  end

  test "a member who owns accounts in another family stays" do
    account = families(:empty).accounts.create!(name: "Legacy savings", balance: 250, currency: "USD", accountable: Depository.new)
    account.update_columns(owner_id: @member.id)
    sign_in @admin

    assert_no_difference "User.count" do
      delete api_v1_family_member_url(@member), as: :json
    end
    assert_response :unprocessable_entity
    assert_equal I18n.t("settings.profiles.destroy.member_owns_other_family_data"), response.parsed_body["message"]
  end

  test "people from other families are not found" do
    sign_in @admin

    assert_no_difference "User.count" do
      delete api_v1_family_member_url(users(:new_email)), as: :json
    end
    assert_response :not_found
  end

  test "API keys cannot remove members" do
    key = ApiKey.create!(user: @admin, name: "Web", scopes: [ "read_write" ], display_key: ApiKey.generate_secure_key)

    assert_no_difference "User.count" do
      delete api_v1_family_member_url(@member), headers: api_headers(key), as: :json
    end
    assert_response :forbidden
  end

  test "needs authentication" do
    delete api_v1_family_member_url(@member), as: :json
    assert_response :unauthorized
  end
end
