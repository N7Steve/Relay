# frozen_string_literal: true

require "test_helper"

class Api::V1::InstanceUsersControllerTest < ActionDispatch::IntegrationTest
  setup do
    @super_admin = users(:sure_support_staff)
    @member = users(:family_member)
  end

  test "lists every family with its users" do
    sign_in @super_admin

    get "/api/v1/instance_users", as: :json

    assert_response :ok
    emails = response.parsed_body["families"].flat_map { |family| family["users"].map { |user| user["email"] } }
    assert_includes emails, @member.email
    me = response.parsed_body["families"].flat_map { |family| family["users"] }.find { |user| user["you"] }
    assert_equal @super_admin.id, me["id"]
    assert_not me["removable"]
  end

  test "family administrators cannot see instance users" do
    sign_in users(:family_admin)

    get "/api/v1/instance_users", as: :json

    assert_response :forbidden
  end

  test "changes a role" do
    sign_in @super_admin

    patch "/api/v1/instance_users/#{@member.id}", params: { user: { role: "admin" } }, as: :json

    assert_response :ok
    assert @member.reload.admin?
  end

  test "rejects a weak password" do
    sign_in @super_admin

    patch "/api/v1/instance_users/#{@member.id}", params: { user: { password: "short" } }, as: :json

    assert_response :unprocessable_entity
  end

  test "never demotes the last super administrator" do
    sign_in @super_admin
    User.where(role: :super_admin).where.not(id: @super_admin.id).update_all(role: "admin")

    patch "/api/v1/instance_users/#{@super_admin.id}", params: { user: { role: "member" } }, as: :json

    assert_response :unprocessable_entity
    assert @super_admin.reload.super_admin?
  end

  test "removal needs the exact confirmation text" do
    sign_in @super_admin

    get "/api/v1/instance_users/#{@member.id}/deletion", as: :json
    assert_response :ok
    assert_equal @member.email, response.parsed_body["confirmation"]

    delete "/api/v1/instance_users/#{@member.id}", params: { confirmation_text: "nope" }, as: :json
    assert_response :unprocessable_entity
    assert @member.reload.active?

    delete "/api/v1/instance_users/#{@member.id}", params: { confirmation_text: @member.email }, as: :json
    assert_response :ok
    assert_not @member.reload.active?
  end

  test "cannot remove yourself" do
    sign_in @super_admin

    delete "/api/v1/instance_users/#{@super_admin.id}", params: { confirmation_text: @super_admin.email }, as: :json

    assert_response :unprocessable_entity
  end

  test "deletes an empty family but not one with users" do
    sign_in @super_admin
    empty = Family.create!(name: "ZZ prueba vacía", currency: "EUR")

    delete "/api/v1/instance_users/families/#{families(:dylan_family).id}", as: :json
    assert_response :unprocessable_entity

    delete "/api/v1/instance_users/families/#{empty.id}", as: :json
    assert_response :ok
    assert_not Family.exists?(empty.id)
  end

  test "revokes pending invitations" do
    sign_in @super_admin
    invitation = families(:dylan_family).invitations.create!(inviter: users(:family_admin), email: "zz-invite@example.com", role: "member")

    delete "/api/v1/instance_users/invitations/#{invitation.id}", as: :json

    assert_response :ok
    assert_not Invitation.exists?(invitation.id)
  end
end
